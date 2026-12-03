import { app, BrowserWindow, dialog, ipcMain, type WebContents, type WebFrameMain } from "electron";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { channel } from "@kraka/interface-core";
import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import { openLocalInputs } from "@kraka/client-runtime/sqlite";
import {
  ensureDeviceKey,
  readDeviceKey,
  registeredEnvironments,
  saveRegistration,
} from "../device-key";
import { desktopInstances } from "../instance";
import {
  environmentLauncher,
  environmentStateDir,
  type EnvironmentFolders,
} from "./local-environment";
import { localDeviceDirectory, type LocalInstance } from "./local-site";
import { bootstrapOwner, ownerSocketPath } from "./owner-bootstrap";
import { isPage } from "./session";
import { workGate } from "./work-gate";
import { openWorkService } from "./work-service";

function instanceReader(folders: EnvironmentFolders): () => Promise<LocalInstance | null> {
  const prefix = join(app.getAppPath(), "..");
  return async () => {
    const stateDir = await environmentStateDir(folders);
    if (stateDir === null) return null;
    const launcher = await environmentLauncher(
      folders,
      async () => (await readActiveRelease(prefix)).launcher,
    );
    if (launcher === null) return null;
    const found = await desktopInstances(() => Promise.resolve(launcher), stateDir).read();
    return found === null ? null : { environmentId: found.environmentId, endpoint: found.endpoint };
  };
}

export function startWorkBridge(control: {
  readonly desk: string;
  readonly isWindow: (contents: WebContents) => boolean;
}) {
  const devices = localDeviceDirectory(process.env, homedir());
  const folders: EnvironmentFolders = {
    platform: process.platform,
    home: homedir(),
    env: process.env,
    uid: process.getuid?.(),
  };
  const storage = openLocalInputs(join(control.desk, "work.sqlite"));
  const service = openWorkService({
    site: {
      environments: () => registeredEnvironments(devices),
      key: (environmentId) => readDeviceKey(devices, environmentId),
      instance: instanceReader(folders),
      async bootstrap(environmentId) {
        const stateDir = await environmentStateDir(folders);
        if (stateDir === null) return false;
        const outcome = await bootstrapOwner({
          socketPath: await ownerSocketPath(stateDir),
          environmentId,
          device: () => ensureDeviceKey(devices),
          save: (device, registration) => saveRegistration(devices, device, registration),
          async confirm(identity, device) {
            const fingerprint = createHash("sha256")
              .update(Buffer.from(device.publicKey, "base64url"))
              .digest("hex")
              .slice(0, 16);
            const options = {
              type: "question" as const,
              message: "Register this desktop as the owner of the local Kraka environment?",
              detail: `Environment ${identity.id}\nDevice key ${fingerprint}\nThe desktop gets the owner's rights on this computer.`,
              buttons: ["Not now", "Register"],
              defaultId: 1,
              cancelId: 0,
            };
            const owner = BrowserWindow.getAllWindows().find((window) => !window.isDestroyed());
            const choice = owner
              ? await dialog.showMessageBox(owner, options)
              : await dialog.showMessageBox(options);
            return choice.response === 1;
          },
        });
        return outcome === "registered";
      },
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
