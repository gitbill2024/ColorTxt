import { BrowserWindow, dialog, ipcMain } from "electron";
import { readerEditDiscardUnsavedMessageBox } from "@shared/colorTxtShowMessageBox";

const allowNextClose = new WeakSet<BrowserWindow>();
const dirtyReaders = new WeakSet<BrowserWindow>();
const approvedUnload = new WeakSet<BrowserWindow>();

/** `app.quit()` 进行中：须绕过关窗拦截，否则 macOS 上 quit 会被 cancel 且进程残留 */
let appIsQuitting = false;

let ipcRegistered = false;

export function confirmReaderWindowsBeforeQuit(): boolean {
  if (appIsQuitting) return true;
  const readers = BrowserWindow.getAllWindows().filter(win => dirtyReaders.has(win));
  // 全部确认后再放行，避免后一个窗口取消时前一个已关闭。
  for (const win of readers) {
    if (dialog.showMessageBoxSync(win, readerEditDiscardUnsavedMessageBox) !== 1) return false;
  }
  for (const win of readers) approvedUnload.add(win);
  appIsQuitting = true;
  return true;
}

export function registerWindowCloseGuardIpc() {
  if (ipcRegistered) return;
  ipcRegistered = true;
  ipcMain.on("window:readerEditDirty", (evt, dirty: unknown) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (!win || typeof dirty !== "boolean") return;
    if (dirty) dirtyReaders.add(win);
    else dirtyReaders.delete(win);
  });
  ipcMain.on("window:proceedClose", (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (!win || win.isDestroyed()) return;
    allowNextClose.add(win);
    approvedUnload.add(win);
    win.close();
  });
}

/**
 * 首次用户关窗时由渲染进程决定是否 `preventDefault`；确认后通过 `window:proceedClose` 再次 `close()`。
 * 须在 `registerWindowCloseGuardIpc()` 之后、窗口创建时调用。
 */
export function attachWindowCloseRequestGuard(win: BrowserWindow) {
  win.webContents.on("will-prevent-unload", event => {
    // Electron 在这里 preventDefault 表示允许卸载。
    if (approvedUnload.delete(win) ||
        dialog.showMessageBoxSync(win, readerEditDiscardUnsavedMessageBox) === 1) {
      event.preventDefault();
    } else {
      appIsQuitting = false;
    }
  });
  win.on("close", (e) => {
    if (allowNextClose.has(win)) {
      allowNextClose.delete(win);
      return;
    }
    if (appIsQuitting) return;
    e.preventDefault();
    if (!win.webContents.isDestroyed()) {
      win.webContents.send("window:requestClose");
    }
  });
}
