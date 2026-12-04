import { app, ipcMain, type WebContents, type WebFrameMain } from "electron";
import { homedir } from "node:os";
import { join } from "node:path";
import type { EnvironmentId } from "@kraka/protocol";
import { channel } from "@kraka/interface-core";
import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import { machineLabel } from "@kraka/client-runtime/machine-label";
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
import { sshPlaces } from "../ssh-hosts";
import { desktopDeviceLabel, desktopPairing } from "./machine-pairing";
import { openMachines, type Machines } from "./machines-service";
import { bootstrapOwner, ownerSocketPath, ownerSocketSupported } from "./owner-bootstrap";
import { unregistrableDetail } from "./platform-plan";
import { openRemoteMachine } from "./remote-machine";
import { isPage } from "./session";
import { systemSshAdding, systemSshLink } from "./ssh-machines";
import { workGate } from "./work-gate";
import { openWorkService, type KeyRenewal, type ListedRow } from "./work-service";

export function startWorkBridge(control: {
  readonly desk: string;
  readonly isWindow: (contents: WebContents) => boolean;
  readonly listed: (machine: string, rows: readonly ListedRow[]) => void;
  readonly removed: (machine: string) => void;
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
  const renewal: KeyRenewal | null = owner
    ? {
        successor: (environmentId) => successorKey(devices, environmentId),
        async adopt(environmentId, renewed) {
          adoptRenewedKey(devices, environmentId, renewed);
        },
      }
    : null;
  const places = sshPlaces(process.env, homedir(), APP_BUILD !== "release");
  const pair = desktopPairing(devices, desktopDeviceLabel(machineLabel()));
  const ssh = systemSshAdding({ places, home: homedir(), prefix, pair });
  let machines: Machines | null = null;
  const remote = (environmentId: EnvironmentId) => machines?.remote(environmentId) ?? false;
  machines = openMachines({
    state: storage.state,
    removed: control.removed,
    local: (hooks) =>
      openWorkService({
        site: {
          environments: () =>
            registeredEnvironments(devices).filter((environmentId) => !remote(environmentId)),
          key: (environmentId) => readDeviceKey(devices, environmentId),
          instance: (starting) => daemon.ensure(starting),
          foreign: remote,
          ...(owner
            ? {
                async bootstrap(environmentId: EnvironmentId) {
                  const carried = await adoptSharedDevice(shared, devices, environmentId).catch(
                    () => "absent" as const,
                  );
                  if (carried === "adopted") {
                    log("info", "carried the desktop's earlier registration into its own folder");
                    return "registered" as const;
                  }
                  return bootstrapOwner({
                    socketPath: await ownerSocketPath(await daemon.stateDir()),
                    environmentId,
                    device: () => ensureDeviceKey(devices),
                    save: (device, registration) => saveRegistration(devices, device, registration),
                  });
                },
              }
            : {}),
          ...(renewal === null ? {} : { renewal }),
          ...(unregistrable === null ? {} : { unregistrable }),
          state: storage.state,
          outbox: storage.outbox,
        },
        listed: (rows) => control.listed("local", rows),
        observed: hooks.state,
      }),
    remote: (environmentId, hooks) =>
      openRemoteMachine({
        desk: control.desk,
        devices,
        catalog: storage.state,
        environmentId,
        hooks,
        renewal,
        listed: (rows) => control.listed(environmentId, rows),
        ssh: systemSshLink({ places, environmentId, catalog: storage.state }),
      }),
    pair,
    ssh,
  });
  const service = machines;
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
    projects: () => service.local.projects(),
    environment: () => service.local.environment(),
    machineOf: (environmentId: string) => service.machineOf(environmentId),
    loaded: () => service.loaded(),
    stopRounds: () => service.local.stopRounds(),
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
