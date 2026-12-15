import { ipcMain } from "electron";
import { FANQIE_IPC } from "@shared/fanqie/ipc";
import { probeFanqieBackend } from "./backend";
import { ensureFanqieRuntime, fanqieRuntimeStatus, stopFanqieRuntime } from "./runtime";
import { discoverFanqie, listFanqieRank } from "./service";
export function registerFanqieIpcHandlers(): void {
  ipcMain.handle(FANQIE_IPC.home, (_, cursor) => discoverFanqie(cursor));
  ipcMain.handle(FANQIE_IPC.rank, (_, query) => listFanqieRank(query));
  ipcMain.handle(FANQIE_IPC.status, () => probeFanqieBackend());
  ipcMain.handle(FANQIE_IPC.retry, async () => {
    try {
      await stopFanqieRuntime();
      await ensureFanqieRuntime();
      return await probeFanqieBackend();
    } catch { return fanqieRuntimeStatus(); }
  });
}
