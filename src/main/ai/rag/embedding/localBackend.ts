import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { access, mkdir, readdir } from "node:fs/promises";
import type { AIConfig, AIEmbeddingEndpoint } from "@shared/aiTypes";
import {
  getBuiltinEmbeddingModel,
  isBuiltinEmbeddingModel,
  resolveHfRemoteHost,
} from "@shared/builtinEmbeddingModels";
import { hfModelIdToCachePathSegments } from "@shared/transformersCachePaths";
import {
  resolveBuiltinModelCacheRoot,
  transformersCacheDirForModelRoot,
} from "../../infra/paths";

type LoadProgressCb = (progress: number) => void;
type EmbedProgressCb = (done: number, total: number) => void;

let worker: Worker | null = null;
let loadedModelId: string | null = null;
let requestCounter = 0;
let generation = 0;
let modelChanges = Promise.resolve();

// load 和 clearCache 回包没有请求编号，同一时刻只允许一项模型变更。
function changeModel(run: (epoch: number) => Promise<void>): Promise<void> {
  const epoch = generation;
  const task = modelChanges.then(() => {
    if (epoch !== generation) throw new Error("Embedding worker disposed");
    return run(epoch);
  });
  modelChanges = task.catch(() => undefined);
  return task;
}

function workerScriptPath(): string {
  return fileURLToPath(
    new URL("./ai/rag/embedding/worker.js", import.meta.url),
  );
}

function getWorker(): Worker {
  if (!worker) {
    const current = new Worker(workerScriptPath(), {
      type: "module",
    } as import("node:worker_threads").WorkerOptions);
    worker = current;
    const reset = () => {
      if (worker !== current) return;
      worker = null;
      loadedModelId = null;
    };
    current.once("error", reset);
    current.once("exit", reset);
  }
  return worker;
}

function buildLoadPayload(cfg: AIConfig, modelId: string) {
  const model = getBuiltinEmbeddingModel(modelId);
  if (!model) throw new Error(`未知内置模型: ${modelId}`);
  const root = resolveBuiltinModelCacheRoot(cfg);
  return {
    modelId: model.id,
    hfModelId: model.hfModelId,
    hfRemoteHost: resolveHfRemoteHost(cfg.embedding.hfRemoteHost),
    transformersCacheDir: transformersCacheDirForModelRoot(root),
  };
}

export function isBuiltinModelLoaded(modelId: string): boolean {
  return loadedModelId === modelId.trim();
}

export function getLoadedBuiltinModelId(): string | null {
  return loadedModelId;
}

function transformersModelCachePath(
  cfg: AIConfig,
  hfModelId: string,
): string {
  const root = resolveBuiltinModelCacheRoot(cfg);
  const cacheDir = transformersCacheDirForModelRoot(root);
  return path.join(cacheDir, ...hfModelIdToCachePathSegments(hfModelId));
}

export async function isBuiltinModelDownloaded(
  cfg: AIConfig,
  modelId: string,
): Promise<boolean> {
  const model = getBuiltinEmbeddingModel(modelId.trim());
  if (!model) return false;
  const target = transformersModelCachePath(cfg, model.hfModelId);
  try {
    await access(target);
    const entries = await readdir(target);
    return entries.length > 0;
  } catch {
    return false;
  }
}

type WorkerReply = {
  type?: string;
  requestId?: string;
  progress?: number;
  done?: number;
  total?: number;
  embeddings?: number[][];
  error?: string;
};

function requestWorker(
  w: Worker,
  message: { type: "load" | "clearCache" | "embed"; requestId?: string; [key: string]: unknown },
  progress?: (reply: WorkerReply) => void,
  signal?: AbortSignal,
): Promise<WorkerReply> {
  return new Promise((resolve, reject) => {
    function cleanup() {
      w.off("message", onMessage);
      w.off("error", fail);
      w.off("exit", onExit);
      signal?.removeEventListener("abort", cancel);
    }
    function fail(error: unknown) {
      cleanup();
      reject(error);
    }
    function onExit(code: number) {
      fail(new Error("Embedding worker exited: " + code));
    }
    function cancel() {
      fail(new DOMException("Aborted", "AbortError"));
      if (worker === w) w.postMessage({ type: "embed:abort", requestId: message.requestId });
    }
    function onMessage(reply: WorkerReply) {
      if (reply.requestId !== message.requestId) return;
      if (worker !== w) return fail(new Error("Embedding worker disposed"));
      if (reply.type === message.type + ":progress") progress?.(reply);
      if (reply.type === message.type + ":error") fail(new Error(reply.error ?? message.type + " failed"));
      if (reply.type === message.type + ":done") {
        cleanup();
        resolve(reply);
      }
    }
    if (signal?.aborted) return fail(new DOMException("Aborted", "AbortError"));
    w.on("message", onMessage);
    w.once("error", fail);
    w.once("exit", onExit);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      w.postMessage(message);
    } catch (error) {
      fail(error);
    }
  });
}

export async function loadBuiltinEmbeddingModel(
  cfg: AIConfig,
  modelId: string,
  onProgress?: LoadProgressCb,
): Promise<void> {
  const id = modelId.trim();
  if (!isBuiltinEmbeddingModel(id)) throw new Error("未知内置模型: " + id);
  return changeModel(async epoch => {
    if (loadedModelId === id) return;
    const payload = buildLoadPayload(cfg, id);
    await mkdir(payload.transformersCacheDir, { recursive: true });
    if (generation !== epoch) throw new Error("Embedding worker disposed");
    const w = getWorker();
    loadedModelId = null;
    await requestWorker(w, { type: "load", ...payload }, reply => {
      if (typeof reply.progress === "number") onProgress?.(reply.progress);
    });
    if (worker !== w) throw new Error("Embedding worker disposed");
    loadedModelId = id;
  });
}

export async function embedBuiltinTexts(
  cfg: AIConfig,
  texts: string[],
  signal?: AbortSignal,
  onProgress?: EmbedProgressCb,
): Promise<number[][]> {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  if (!worker || !loadedModelId || loadedModelId !== cfg.embedding.builtinModel.trim()) {
    throw new Error("MODEL_NOT_LOADED");
  }
  if (texts.length === 0) return [];
  const requestId = "req-" + ++requestCounter;
  const reply = await requestWorker(worker, { type: "embed", requestId, texts },
    m => onProgress?.(m.done ?? 0, m.total ?? texts.length), signal);
  return reply.embeddings ?? [];
}

export async function disposeLocalEmbeddingBackend(): Promise<void> {
  generation++;
  loadedModelId = null;
  const w = worker;
  worker = null;
  if (w) await w.terminate();
}

export async function clearBuiltinModelCache(
  cfg: AIConfig,
  modelId: string,
): Promise<void> {
  const model = getBuiltinEmbeddingModel(modelId.trim());
  if (!model) throw new Error("未知内置模型: " + modelId);
  const cacheDir = transformersCacheDirForModelRoot(resolveBuiltinModelCacheRoot(cfg));
  return changeModel(async () => {
    const w = getWorker();
    loadedModelId = null;
    try {
      await requestWorker(w, {
        type: "clearCache",
        hfModelId: model.hfModelId,
        transformersCacheDir: cacheDir,
      });
    } finally {
      if (worker === w) {
        worker = null;
        await w.terminate();
      }
    }
  });
}

export function resolveBuiltinEndpoint(
  endpoint: AIEmbeddingEndpoint,
): AIEmbeddingEndpoint {
  return endpoint;
}
