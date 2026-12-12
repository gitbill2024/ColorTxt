import { randomUUID } from "node:crypto";
import type { WebContents } from "electron";
import { ipcMain } from "electron";

/** 向渲染进程索取与阅读器一致的章节原文（标题行至下一章前） */
export async function fetchChapterPlainTextFromRenderer(
  webContents: WebContents,
  chapterIndex: number,
  maxChars: number,
): Promise<string | null> {
  if (webContents.isDestroyed()) return null;
  const replyChannel = `ai:chapter-plain-reply:${randomUUID()}`;
  return new Promise((resolve) => {
    function finish(value: string | null) {
      clearTimeout(timeout);
      ipcMain.removeAllListeners(replyChannel);
      webContents.off("destroyed", cancel);
      resolve(value);
    }
    const cancel = () => finish(null);
    const timeout = setTimeout(cancel, 20_000);
    webContents.once("destroyed", cancel);
    ipcMain.once(replyChannel, (event, text: unknown) => {
      finish(event.sender === webContents && typeof text === "string" ? text : null);
    });
    try {
      webContents.send("ai:chapter-plain-request", { replyChannel, chapterIndex, maxChars });
    } catch {
      cancel();
    }
  });
}
