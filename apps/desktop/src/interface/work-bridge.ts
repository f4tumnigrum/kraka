import { app, ipcMain, type WebContents, type WebFrameMain } from "electron";
import { homedir } from "node:os";
import { join } from "node:path";
import { channel } from "@kraka/interface-core";
import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import { openLocalInputs } from "@kraka/client-runtime/sqlite";
import { readDeviceKey, registeredEnvironments } from "../device-key";
import { desktopInstances } from "../instance";
import { localDeviceDirectory, type LocalInstance } from "./local-site";
import { isPage } from "./session";
import { workGate } from "./work-gate";
import { openWorkService } from "./work-service";

function instanceReader(): () => Promise<LocalInstance | null> {
  const stateDir = process.env["KRAKA_STATE_DIR"];
  if (stateDir === undefined || stateDir === "") return () => Promise.resolve(null);
  const prefix = join(app.getAppPath(), "..");
  const instances = desktopInstances(
    async () => (await readActiveRelease(prefix)).launcher,
    stateDir,
  );
  return async () => {
    const found = await instances.read();
    return found === null ? null : { environmentId: found.environmentId, endpoint: found.endpoint };
  };
}

export function startWorkBridge(control: {
  readonly desk: string;
  readonly isWindow: (contents: WebContents) => boolean;
}) {
  const devices = localDeviceDirectory(process.env, homedir());
  const storage = openLocalInputs(join(control.desk, "work.sqlite"));
  const service = openWorkService({
    site: {
      environments: () => registeredEnvironments(devices),
      key: (environmentId) => readDeviceKey(devices, environmentId),
      instance: instanceReader(),
      state: storage.state,
      outbox: storage.outbox,
    },
  });
  const handle = workGate<WebFrameMain, WebContents>({
    channel: channel.workPush,
    isPage,
    isWindow: control.isWindow,
    service,
    watch(contents, forget) {
      contents.once("destroyed", forget);
      contents.on("render-process-gone", forget);
      contents.on("did-start-navigation", (details) => {
        if (details.isMainFrame && !details.isSameDocument) forget();
      });
    },
  });
  ipcMain.handle(channel.workRequest, (event, message: unknown, bytes: unknown) =>
    handle(event, message, bytes),
  );
  return {
    foreground: () => service.foreground(),
    async close() {
      ipcMain.removeHandler(channel.workRequest);
      try {
        await service.close();
      } finally {
        storage.close();
      }
    },
  };
}
