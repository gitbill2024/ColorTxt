import type { WebDavAuthPayload, WebDavWriteCondition } from "@shared/webDavIpc";
import { appConfirm } from "../services/appDialog";

export async function digest(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

export async function syncKey(auth: WebDavAuthPayload): Promise<string> {
  const key = JSON.stringify([auth.url, auth.username, auth.remoteDir || "ColorTxt"]);
  return "colortxt:findBookBookshelfWebDavSync" + ":" + await digest(key);
}

/** 同一账户下每份配置独立比较上次成功同步的摘要。 */
export async function uploadWebDavJson(auth: WebDavAuthPayload, path: string, body: string) {
  const api = window.colorTxt.webdav;
  const versionKey = (await syncKey(auth)) + ":" + path;
  const text = body.trim();
  try {
    JSON.parse(text);
  } catch {
    return { ok: false as const, error: "本地 JSON 格式错误，未上传：" + path };
  }
  const hash = await digest(text);
  const remote = await api.getText(auth, path);
  let condition: WebDavWriteCondition = "absent";
  if (remote.ok) {
    const remoteHash = await digest(remote.text.trim());
    if (remoteHash === hash) {
      localStorage.setItem(versionKey, hash);
      return { ok: true as const };
    }
    const previous = localStorage.getItem(versionKey);
    const reason = previous ? "远端已发生变化" : "本地与远端内容不同";
    if (previous !== remoteHash &&
        !await appConfirm(path + " " + reason + "，是否用本地内容覆盖远端？", "WebDAV 同步冲突")) {
      return { ok: false as const, error: "未覆盖远端文件：" + path };
    }
    condition = { etag: remote.etag, lastModified: remote.lastModified };
  } else if (!/404|远端文件不存在/.test(remote.error)) {
    return remote;
  } else if (localStorage.getItem(versionKey) &&
      !await appConfirm(path + " 已从远端删除，是否重新上传？", "WebDAV 同步冲突")) {
    return { ok: false as const, error: "未恢复已删除的远端文件：" + path };
  }
  const result = await api.putText(auth, path, text + "\n", undefined, condition);
  if (result.ok) localStorage.setItem(versionKey, hash);
  return result;
}
