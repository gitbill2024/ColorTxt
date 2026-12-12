import { ipcMain, type WebContents } from "electron";
import { createReadStream, watch } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import iconv from "iconv-lite";

/** 每个阅读窗口只保留最新的磁盘监听和读取流。 */
export function registerReaderFileIpc(detectEncoding: (file: string) => Promise<string>) {
  const watches = new WeakMap<WebContents, AbortController>();
  ipcMain.removeHandler("file:watchCurrent");
  ipcMain.handle("file:watchCurrent", async ({ sender }, rawPath: unknown) => {
    watches.get(sender)?.abort();
    const file = typeof rawPath === "string" ? rawPath.trim() : "";
    if (!file || sender.isDestroyed()) return;

    // 在第一次 await 前登记，切书、关闭和取消均可中止正在初始化的监听。
    const controller = new AbortController();
    const { signal } = controller;
    watches.set(sender, controller);
    const stop = () => controller.abort();
    let timer: ReturnType<typeof setTimeout> | undefined;
    sender.once("destroyed", stop);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      sender.off("destroyed", stop);
      if (watches.get(sender) === controller) watches.delete(sender);
    }, { once: true });

    try {
      let previous = await stat(file);
      if (signal.aborted || !previous.isFile()) return stop();
      const target = await realpath(file);
      if (signal.aborted) return;
      const name = path.basename(target);
      const changed = async () => {
        try {
          const current = await stat(file);
          if (signal.aborted || !current.isFile()) return;
          if (current.ino === previous.ino && current.size === previous.size &&
              current.mtimeMs === previous.mtimeMs && current.ctimeMs === previous.ctimeMs) return;
          previous = current;
          sender.send("file:disk-changed", { path: file, mtimeMs: current.mtimeMs });
        } catch {
          // 外部编辑器替换文件时路径可能短暂不存在，等待下次目录事件。
        }
      };
      const watcher = watch(path.dirname(target), { signal }, (_event, filename) => {
        if (signal.aborted || (filename && filename !== name)) return;
        clearTimeout(timer);
        timer = setTimeout(changed, 280);
      });
      watcher.on("error", stop);
      await changed();
    } catch {
      stop();
    }
  });

  const activeStreamBySenderId = new Map<
    number,
    ReturnType<typeof createReadStream>
  >();
  const streamRequestSeqBySenderId = new Map<number, number>();

  // Stream file content to renderer in chunks. Renderer assembles text + detects chapters.
  ipcMain.on("file:stream", async (evt, arg: unknown) => {
    const physicalPath =
      typeof arg === "string"
        ? arg
        : arg &&
            typeof arg === "object" &&
            "physicalPath" in arg &&
            typeof (arg as { physicalPath: unknown }).physicalPath === "string"
          ? (arg as { physicalPath: string }).physicalPath
          : "";
    const sessionFilePathRaw =
      arg &&
      typeof arg === "object" &&
      "sessionFilePath" in arg &&
      typeof (arg as { sessionFilePath: unknown }).sessionFilePath === "string"
        ? (arg as { sessionFilePath: string }).sessionFilePath.trim()
        : "";
    const sessionFilePath =
      sessionFilePathRaw.length > 0 ? sessionFilePathRaw : undefined;

    if (!physicalPath) return;

    const sender = evt.sender;
    const senderId = sender.id;
    if (!streamRequestSeqBySenderId.has(senderId)) {
      sender.once("destroyed", () => {
        streamRequestSeqBySenderId.delete(senderId);
        activeStreamBySenderId.get(senderId)?.destroy();
        activeStreamBySenderId.delete(senderId);
      });
    }
    const prevStream = activeStreamBySenderId.get(senderId);
    if (prevStream) {
      // 切换文件时立即终止上一个读取流，避免旧 chunk 继续涌入。
      prevStream.destroy();
      activeStreamBySenderId.delete(senderId);
    }
    const requestId = (streamRequestSeqBySenderId.get(senderId) ?? 0) + 1;
    streamRequestSeqBySenderId.set(senderId, requestId);

    const isCurrent = () => !sender.isDestroyed() &&
      streamRequestSeqBySenderId.get(senderId) === requestId;
    const streamMeta = {
      filePath: physicalPath,
      ...(sessionFilePath != null ? { sessionFilePath } : {}),
    };

    let totalBytes = 0;
    try {
      const st = await stat(physicalPath);
      if (!isCurrent()) return;
      if (!st.isFile()) {
        sender.send("file:stream-error", {
          requestId,
          ...streamMeta,
          message: "路径不是可读文件",
        });
        return;
      }
      totalBytes = st.size;
    } catch (err) {
      if (!isCurrent()) return;
      sender.send("file:stream-error", {
        requestId,
        ...streamMeta,
        message:
          err instanceof Error ? err.message : "文件不存在或不可访问",
      });
      return;
    }

    try {
      const encoding = await detectEncoding(physicalPath);
      if (!isCurrent()) return;
      const decoder = iconv.getDecoder(encoding);
      const fileStream = createReadStream(physicalPath, {
        highWaterMark: 1024 * 256,
      });
      activeStreamBySenderId.set(senderId, fileStream);

      sender.send("file:stream-start", {
        requestId,
        ...streamMeta,
        encoding,
        totalBytes,
      });

      let readBytes = 0;
      fileStream.on("data", (chunk: string | Buffer) => {
        if (!isCurrent()) return;
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        readBytes += buf.length;
        const text = decoder.write(buf);
        sender.send("file:stream-chunk", {
          requestId,
          ...streamMeta,
          text,
          readBytes,
          totalBytes,
        });
      });
      fileStream.on("end", () => {
        if (!isCurrent()) return;
        const tail = decoder.end();
        if (tail) {
          sender.send("file:stream-chunk", {
            requestId,
            ...streamMeta,
            text: tail,
            readBytes,
            totalBytes,
          });
        }
        activeStreamBySenderId.delete(senderId);
        sender.send("file:stream-end", { requestId, ...streamMeta });
      });
      fileStream.on("error", (err) => {
        if (!isCurrent()) return;
        activeStreamBySenderId.delete(senderId);
        sender.send("file:stream-error", {
          requestId,
          ...streamMeta,
          message: err?.message ?? String(err),
        });
      });
    } catch (err) {
      if (!isCurrent()) return;
      sender.send("file:stream-error", {
        requestId,
        ...streamMeta,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

}
