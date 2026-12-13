/**
 * 经 IPC 传入主进程的 `dialog.showMessageBox` 选项。
 * 与 Electron `MessageBoxOptions` 对齐的可序列化子集（不含 `signal`；`icon` 仅支持字符串路径）。
 */
export type ColorTxtShowMessageBoxOptions = {
  message: string;
  type?: "none" | "info" | "error" | "question" | "warning";
  buttons?: string[];
  defaultId?: number;
  title?: string;
  detail?: string;
  checkboxLabel?: string;
  checkboxChecked?: boolean;
  icon?: string;
  cancelId?: number;
  noLink?: boolean;
  normalizeAccessKeys?: boolean;
  /** `@platform darwin` */
  textWidth?: number;
};

export type ColorTxtShowMessageBoxResult = {
  response: number;
  checkboxChecked: boolean;
};

export const readerEditDiscardUnsavedMessageBox = {
  type: "warning",
  title: "修改未保存",
  buttons: ["取消", "确定"],
  defaultId: 0,
  cancelId: 0,
  message: "当前文件已修改但尚未保存，确定要放弃这些改动吗？",
  noLink: true,
} satisfies ColorTxtShowMessageBoxOptions;
