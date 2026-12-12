import { app, safeStorage } from "electron";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { chmod, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SecretSlotId } from "@shared/secretSlots";

type SecretsBackend = "safeStorage" | "appBound";

type SecretsFileV1 = {
  version: 1;
  backend: SecretsBackend;
  values: Partial<Record<string, string>>;
};

const SECRETS_FILE = "secrets.v1.json";
const APP_BOUND_SALT = "colortxt-secrets-v1";
const APP_BOUND_IV_LEN = 12;
const APP_BOUND_TAG_LEN = 16;

let memoryCache: SecretsFileV1 | null = null;
let secretsWriteQueue: Promise<void> = Promise.resolve();

function runSerializedSecretsWrite<T>(fn: () => Promise<T>): Promise<T> {
  const task = secretsWriteQueue.then(fn, fn);
  secretsWriteQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

export function isSystemSecretEncryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

export function secretStorageBackendLabel(): SecretsBackend | "unavailable" {
  return isSystemSecretEncryptionAvailable() ? "safeStorage" : "appBound";
}

function secretsFilePath(): string {
  return path.join(app.getPath("userData"), "ai", SECRETS_FILE);
}

function emptySecretsFile(): SecretsFileV1 {
  return {
    version: 1,
    backend: isSystemSecretEncryptionAvailable() ? "safeStorage" : "appBound",
    values: {},
  };
}

function appBoundKey(): Buffer {
  const seed = `${app.getPath("userData")}:${APP_BOUND_SALT}`;
  return scryptSync(seed, APP_BOUND_SALT, 32);
}

function encryptAppBound(plain: string): string {
  const iv = randomBytes(APP_BOUND_IV_LEN);
  const cipher = createCipheriv("aes-256-gcm", appBoundKey(), iv);
  const enc = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

function decryptAppBound(payloadB64: string): string {
  const buf = Buffer.from(payloadB64, "base64");
  if (buf.length <= APP_BOUND_IV_LEN + APP_BOUND_TAG_LEN) return "";
  const iv = buf.subarray(0, APP_BOUND_IV_LEN);
  const tag = buf.subarray(APP_BOUND_IV_LEN, APP_BOUND_IV_LEN + APP_BOUND_TAG_LEN);
  const data = buf.subarray(APP_BOUND_IV_LEN + APP_BOUND_TAG_LEN);
  const decipher = createDecipheriv("aes-256-gcm", appBoundKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString(
    "utf8",
  );
}

function encryptSecret(plain: string, backend: SecretsBackend): string {
  if (!plain) return "";
  if (backend === "safeStorage") {
    if (!isSystemSecretEncryptionAvailable()) {
      return encryptAppBound(plain);
    }
    return safeStorage.encryptString(plain).toString("base64");
  }
  return encryptAppBound(plain);
}

/**
 * secrets 文件只有一个整文件级 backend 标记，但 backend 会在系统密钥环可用性变化时切换
 * （setSecret / setSecretsBatch 每次写入都按当前可用性重写 file.backend）。
 * 于是「旧 slot 仍用 A 加密、文件标记已切成 B」的错配会出现；只按标记解密会失败并静默返回空串，
 * 表现为 API Key / WebDAV 密码「凭空消失」。
 * 这里改为：先按标记的 backend 解密，失败再按另一种尝试；两种都失败才返回空串并打印告警。
 */
// 空串一律视为解密失败：setSecret 从不写入空密钥，decryptAppBound 对过短载荷会返回空串而不抛错，
// 若当成成功就会跳过另一种 backend 的尝试。
function trySafeStorageDecrypt(payloadB64: string): string | null {
  if (!isSystemSecretEncryptionAvailable()) return null;
  try {
    const plain = safeStorage.decryptString(Buffer.from(payloadB64, "base64"));
    return plain ? plain : null;
  } catch {
    return null;
  }
}

function tryAppBoundDecrypt(payloadB64: string): string | null {
  try {
    const plain = decryptAppBound(payloadB64);
    return plain ? plain : null;
  } catch {
    return null;
  }
}

function decryptSecret(payloadB64: string, backend: SecretsBackend): string {
  if (!payloadB64) return "";
  const attempts =
    backend === "safeStorage"
      ? [trySafeStorageDecrypt, tryAppBoundDecrypt]
      : [tryAppBoundDecrypt, trySafeStorageDecrypt];
  for (const attempt of attempts) {
    const plain = attempt(payloadB64);
    if (plain != null) return plain;
  }
  console.error(
    `[secretStorage] 解密失败（backend=${backend}）：对应密钥将按未配置处理，需要重新填写`,
  );
  return "";
}

async function persistSecretsFile(file: SecretsFileV1): Promise<void> {
  const dir = path.dirname(secretsFilePath());
  await mkdir(dir, { recursive: true });
  const p = secretsFilePath();
  const tmp = `${p}.${randomBytes(8).toString("hex")}.tmp`;
  const json = `${JSON.stringify(file, null, 2)}\n`;
  try {
    await writeFile(tmp, json, { mode: 0o600 });
    await chmod(tmp, 0o600).catch(() => undefined);
    for (let retry = 0; ; retry++) {
      try {
        await rename(tmp, p);
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (retry >= 2 || !["EBUSY", "EPERM", "EACCES"].includes(code ?? "")) throw error;
        await new Promise(resolve => setTimeout(resolve, 50 * (retry + 1)));
      }
    }
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
  memoryCache = structuredClone(file);
}

async function loadSecretsFile(): Promise<SecretsFileV1> {
  if (memoryCache) return memoryCache;
  try {
    const raw = JSON.parse(await readFile(secretsFilePath(), "utf-8")) as unknown;
    if (
      raw &&
      typeof raw === "object" &&
      (raw as SecretsFileV1).version === 1 &&
      (raw as SecretsFileV1).values !== null &&
      typeof (raw as SecretsFileV1).values === "object" &&
      !Array.isArray((raw as SecretsFileV1).values) &&
      Object.values((raw as SecretsFileV1).values).every(v => typeof v === "string")
    ) {
      const file = raw as SecretsFileV1;
      file.backend =
        file.backend === "safeStorage" || file.backend === "appBound"
          ? file.backend
          : isSystemSecretEncryptionAvailable()
            ? "safeStorage"
            : "appBound";
      memoryCache = file;
      return file;
    }
    throw new Error("密钥文件格式异常，已停止写入");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const created = emptySecretsFile();
  memoryCache = created;
  return created;
}

export async function getSecret(slot: SecretSlotId): Promise<string> {
  const file = await loadSecretsFile();
  const enc = file.values[slot];
  if (!enc) return "";
  return decryptSecret(enc, file.backend);
}

export async function setSecret(
  slot: SecretSlotId,
  plain: string,
): Promise<void> {
  await runSerializedSecretsWrite(async () => {
    const file = structuredClone(await loadSecretsFile());
    const trimmed = plain.trim();
    if (!trimmed) {
      delete file.values[slot];
    } else {
      file.backend = isSystemSecretEncryptionAvailable()
        ? "safeStorage"
        : "appBound";
      file.values[slot] = encryptSecret(trimmed, file.backend);
    }
    await persistSecretsFile(file);
  });
}

export async function clearSecret(slot: SecretSlotId): Promise<void> {
  await setSecret(slot, "");
}

export async function setSecretsBatch(
  entries: Partial<Record<SecretSlotId, string>>,
  opts?: { skipEmpty?: boolean },
): Promise<void> {
  await runSerializedSecretsWrite(async () => {
    const file = structuredClone(await loadSecretsFile());
    file.backend = isSystemSecretEncryptionAvailable()
      ? "safeStorage"
      : "appBound";
    for (const [slot, value] of Object.entries(entries) as Array<
      [SecretSlotId, string | undefined]
    >) {
      const trimmed = (value ?? "").trim();
      if (!trimmed) {
        if (!opts?.skipEmpty) delete file.values[slot];
      } else {
        file.values[slot] = encryptSecret(trimmed, file.backend);
      }
    }
    await persistSecretsFile(file);
  });
}

/** 读取已废弃 slot（仅迁移用） */
export async function getDeprecatedSecret(slot: string): Promise<string> {
  const file = await loadSecretsFile();
  const enc = file.values[slot];
  if (!enc) return "";
  return decryptSecret(enc, file.backend);
}

/** 从磁盘删除已废弃 slot */
export async function purgeDeprecatedSecretSlots(
  slots: readonly string[],
): Promise<void> {
  if (slots.length === 0) return;
  await runSerializedSecretsWrite(async () => {
    const file = structuredClone(await loadSecretsFile());
    let changed = false;
    for (const slot of slots) {
      if (file.values[slot]) {
        delete file.values[slot];
        changed = true;
      }
    }
    if (changed) await persistSecretsFile(file);
  });
}
