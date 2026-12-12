import {
  ipcMain,
  type IpcMain,
  type IpcMainEvent,
  type WebContents,
} from "electron";

/**
 * IPC 发送方白名单。
 *
 * 主进程注册了 200+ 个 ipcMain 通道，其中不少是无约束原语（任意路径读写 / 删除、
 * 打开外部链接等）。Electron 默认对所有 webContents 一视同仁：书源引擎为过 JS 挑战
 * 创建的后台 WebView、登录验证窗里加载的第三方站点，一旦拿到 preload（或将来误配
 * webPreferences），就能直接调用这些通道。
 *
 * 这里不逐个改写 handler，而是在安装时统一给 ipcMain.handle / on / once 等包一层：
 * 只有「应用自己的页面」（由 trustRendererWebContents 登记）的**主 frame** 发来的
 * 消息才会到达业务 handler，其余一律拦截，并打印一条带通道名与来源 URL 的告警。
 *
 * 约定：
 * - 新增窗口类型时，在 new BrowserWindow 之后立刻调用 trustRendererWebContents。
 * - EventEmitter 通过包装器的 listener 属性支持使用原始引用移除监听器。
 * - 通道名与载荷校验仍由各 handler 自己负责，本模块只回答「谁在调用」。
 */

const trustedRenderers = new WeakMap<WebContents, Set<string> | null>();
const reportedUntrusted = new Set<string>();
let installed = false;

/** 登记应用自有页面的 webContents（仅加载随应用发布的 HTML、使用应用 preload 的窗口） */
export function trustRendererWebContents(wc: WebContents, channels?: string[]): void {
  trustedRenderers.set(wc, channels ? new Set(channels) : null);
}

/** handle 与 on 两种事件的公共部分 */
type SenderEvent = Pick<IpcMainEvent, "sender" | "senderFrame">;

/**
 * 消息是否来自该 webContents 的主 frame。
 * 无法核实主 frame 时拒绝。
 */
function isFromMainFrame(event: SenderEvent): boolean {
  const frame = event.senderFrame;
  if (!frame) return false;
  let main: WebContents["mainFrame"] | null;
  try {
    main = event.sender.mainFrame;
  } catch {
    return false;
  }
  if (!main) return false;
  return (
    frame.processId === main.processId && frame.routingId === main.routingId
  );
}

function isTrustedIpcSender(event: SenderEvent, channel: string): boolean {
  const allowed = trustedRenderers.get(event.sender);
  if ((allowed === null || allowed?.has(channel)) && isFromMainFrame(event)) {
    return true;
  }
  let source = "?";
  try {
    source = new URL(event.senderFrame?.url || event.sender.getURL()).protocol;
  } catch {
    /* webContents 已销毁 */
  }
  const key = `${channel} @ ${source}`;
  if (!reportedUntrusted.has(key)) {
    if (reportedUntrusted.size >= 256) reportedUntrusted.clear();
    reportedUntrusted.add(key);
    console.warn(
      `[ipc-guard] 已拦截不可信来源的 IPC：channel=${channel} source=${source}`,
    );
  }
  return false;
}

type HandleListener = Parameters<IpcMain["handle"]>[1];
type EventListener = Parameters<IpcMain["on"]>[1];

function guardedHandle(channel: string, listener: HandleListener): HandleListener {
  return (event, ...args) => {
    if (!isTrustedIpcSender(event, channel)) {
      throw new Error(`IPC channel "${channel}" rejected: untrusted sender`);
    }
    return listener(event, ...args);
  };
}

function guarded(
  channel: string,
  listener: EventListener,
  once = false,
): EventListener {
  let fired = false;
  const wrapped: EventListener = (event, ...args) => {
    if (fired || !isTrustedIpcSender(event, channel)) return;
    if (once) {
      fired = true;
      ipcMain.removeListener(channel, wrapped);
    }
    listener.call(ipcMain, event, ...args);
  };
  return Object.assign(wrapped, { listener });
}

/** 必须先于任何 ipcMain.handle / on / once 注册调用（见模块注释） */
export function installIpcSenderGuard(): void {
  if (installed) return;
  installed = true;

  const origHandle: IpcMain["handle"] = ipcMain.handle.bind(ipcMain);
  const origHandleOnce: IpcMain["handleOnce"] =
    ipcMain.handleOnce.bind(ipcMain);
  const origOn: IpcMain["on"] = ipcMain.on.bind(ipcMain);
  const origAddListener: IpcMain["addListener"] =
    ipcMain.addListener.bind(ipcMain);

  ipcMain.handle = ((channel: string, listener: HandleListener) => {
    origHandle(channel, guardedHandle(channel, listener));
  }) as IpcMain["handle"];

  ipcMain.handleOnce = ((channel: string, listener: HandleListener) => {
    origHandleOnce(channel, guardedHandle(channel, listener));
  }) as IpcMain["handleOnce"];

  ipcMain.on = ((channel: string, listener: EventListener) =>
    origOn(channel, guarded(channel, listener))) as IpcMain["on"];
  ipcMain.once = ((channel: string, listener: EventListener) =>
    origOn(channel, guarded(channel, listener, true))) as IpcMain["once"];
  ipcMain.addListener = ((channel: string, listener: EventListener) =>
    origAddListener(channel, guarded(channel, listener))) as IpcMain["addListener"];
}
