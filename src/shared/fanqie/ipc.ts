import type { FanqieBackendStatus } from "./types";
export const FANQIE_IPC = { home: "fanqie:home", rank: "fanqie:rank", status: "fanqie:status", retry: "fanqie:retry" } as const;
export type FanqieIpcApi = {
  fanqieHome: (cursor?: import("./types").FanqieCursor) => Promise<import("./types").FanqieDiscovery>;
  fanqieRank: (query: import("./types").FanqieRankQuery) => Promise<import("./types").FanqieRankPage>;
  fanqieStatus: () => Promise<FanqieBackendStatus>;
  fanqieRetry: () => Promise<FanqieBackendStatus>;
};
