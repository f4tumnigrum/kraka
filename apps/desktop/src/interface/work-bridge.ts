import { app, ipcMain, type WebContents, type WebFrameMain } from "electron";
import { homedir } from "node:os";
import { join } from "node:path";
import { channel } from "@kraka/interface-core";
import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import { openLocalInputs } from "@kraka/client-runtime/sqlite";
import {
  adoptRenewedKey,
  adoptSharedDevice,
  ensureDeviceKey,
  readDeviceKey,
  registeredEnvironments,
  saveRegistration,
  successorKey,
} from "../device-key";
import { localDaemon } from "./local-daemon";
import type { EnvironmentFolders } from "./local-environment";
import { desktopDeviceDirectory, sharedDeviceDirectory } from "./local-site";
import { log } from "./log";
import { bootstrapOwner, ownerSocketPath, ownerSocketSupported } from "./owner-bootstrap";
import { unregistrableDetail } from "./platform-plan";
import { isPage } from "./session";
import { workGate } from "./work-gate";
import { openWorkService, type ListedRow } from "./work-service";

export function startWorkBridge(control: {
  readonly desk: string;
  readonly isWindow: (contents: WebContents) => boolean;
  readonly listed: (rows: readonly ListedRow[]) => void;
}) {
  const owner = ownerSocketSupported(process.platform);
  const devices = desktopDeviceDirectory(process.env, homedir(), control.desk, owner);
  const shared = sharedDeviceDirectory(process.env, homedir());
  const unregistrable = unregistrableDetail(process.platform);
  const folders: EnvironmentFolders = {
    platform: process.platform,
    home: homedir(),
    env: process.env,
    uid: process.getuid?.(),
  };
  const prefix = join(app.getAppPath(), "..");
  const daemon = localDaemon({
    folders,
    installed: async () => (await readActiveRelease(prefix)).launcher,
  });
  const storage = openLocalInputs(join(control.desk, "work.sqlite"));
  const service = openWorkService({
    site: {
      environments: () => registeredEnvironments(devices),
      key: (environmentId) => readDeviceKey(devices, environmentId),
      instance: (starting) => daemon.ensure(starting),
      ...(owner
        ? {
            async bootstrap(environmentId) {
              const carried = await adoptSharedDevice(shared, devices, environmentId).catch(
                () => "absent" as const,
              );
              if (carried === "adopted") {
                log("info", "carried the desktop's earlier registration into its own folder");
                return "registered";
              }
              return bootstrapOwner({
                socketPath: await ownerSocketPath(await daemon.stateDir()),
                environmentId,
                device: () => ensureDeviceKey(devices),
                save: (device, registration) => saveRegistration(devices, device, registration),
              });
            },
            renewal: {
              successor: (environmentId) => successorKey(devices, environmentId),
              async adopt(environmentId, renewed) {
                adoptRenewedKey(devices, environmentId, renewed);
              },
            },
          }
        : {}),
      ...(unregistrable === null ? {} : { unregistrable }),
      state: storage.state,
      outbox: storage.outbox,
    },
    listed: control.listed,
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
  service.start();
  return {
    foreground: () => service.foreground(),
    suspend: () => service.suspend(),
    resume: () => service.start(),
    projects: () => service.projects(),
    environment: () => service.environment(),
    stopRounds: () => service.stopRounds(),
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

export type WorkBridge = ReturnType<typeof startWorkBridge>;
