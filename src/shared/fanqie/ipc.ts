import type { FanqieBackendStatus } from "./types";
export const FANQIE_IPC = { status: "fanqie:status", retry: "fanqie:retry" } as const;
export type FanqieIpcApi = {
  fanqieStatus: () => Promise<FanqieBackendStatus>;
  fanqieRetry: () => Promise<FanqieBackendStatus>;
};
