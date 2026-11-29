import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import { app, BrowserWindow, ipcMain, dialog, Notification, shell, powerMonitor } from "electron";
import { join, basename } from "node:path";
import { stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import * as v from "valibot";
import {
  DESKTOP_IPC,
  AttachmentIdSchema,
  EnvironmentIdSchema,
  ThreadIdSchema,
  RouteIdSchema,
  type Route,
} from "@kraka/protocol";
import { readDeviceSetting, type ClientPlatformCapabilities } from "@kraka/client-runtime";
import { observeNativeThread, type InstalledThread } from "@kraka/client-runtime/native-thread";
import { dispatchDesktop, type DesktopMethod } from "./bridge";
import { openDesktopProfile } from "./profile";
import { desktopInstances } from "./instance";
import { routeSwitch } from "./route-switch";
import { SshForwardManager } from "./ssh-forward";
import { freeLoopbackPort, spawnSystemSsh } from "./ssh-process";

async function launch() {
  const environmentId = v.parse(
    EnvironmentIdSchema,
    app.commandLine.getSwitchValue("environment-id"),
  );
  const threadId = v.parse(ThreadIdSchema, app.commandLine.getSwitchValue("thread-id"));
  const appDir = app.getAppPath();
  const prefix = join(appDir, "..");

  const stateDir = app.commandLine.getSwitchValue("state-dir");
  if (!stateDir) throw Error("Missing environment state directory");
  const instances = desktopInstances(
    async () => (await readActiveRelease(prefix)).launcher,
    stateDir,
  );
  const profile = await openDesktopProfile(app.getPath("userData"), environmentId, threadId);
  const routeId = v.parse(RouteIdSchema, environmentId + "-local");
  const document = pathToFileURL(join(appDir, "thread.html"));
  document.search = new URLSearchParams({ environmentId, threadId, routeId }).toString();
  const url = document.href;
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      defaultFontSize: readDeviceSetting(await profile.deviceSettings.read("fontSize")).value,
      preload: join(appDir, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  type Viewer = ReturnType<typeof observeNativeThread>;
  let viewer: Viewer | undefined;
  let closed = false;
  let latest: InstalledThread | undefined;
  let epochs = 0,
    deviceSignatures = 0;
  // Private to the main process. Each record carries IDs, counts and sanitized diagnostics only.
  const observed = (record: object) => app.emit("kraka:host-observation", record);
  const sshConfig = app.commandLine.getSwitchValue("ssh-config");
  const forwards = new SshForwardManager({
    profile: (key) =>
      key.environmentId === environmentId && !closed
        ? profile.sshProfile(key.routeId)
        : Promise.resolve(null),
    freePort: freeLoopbackPort,
    spawn: spawnSystemSsh,
    after(ms, callback) {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
    epoch: () => ++epochs,
    ...(sshConfig && { configFile: sshConfig }),
    observe: observed,
  });
  const routes = routeSwitch<Viewer>({
    environmentId,
    route: (id) => profile.route(id),
    forwards,
    epoch: () => ++epochs,
    utcMilliseconds: Date.now,
    current(next) {
      viewer = next ?? undefined;
      latest = undefined;
    },
    settled: (result) => observed({ ...result, deviceSignatures }),
    view(route, events, forward) {
      // A dial can fail inside the constructor, before the session exists.
      const own: { viewer?: Viewer } = {};
      own.viewer = observeNativeThread({
        route,
        registration: profile.registration,
        sign(text) {
          deviceSignatures++;
          return profile.sign(text);
        },
        store: profile.store,
        threadId,
        snapshot(s) {
          if (viewer === own.viewer && s.phase !== "sendable") latest = undefined;
          events.snapshot(s);
        },
        installed(record) {
          if (viewer !== own.viewer) return;
          latest = record;
          if (!closed) window.webContents.send("kraka:installed", record);
        },
        failed() {},
        diagnostic: events.diagnostic,
        // The forward reports how SSH ended a connection that never produced a hello.
        ...(forward && { transport: () => forward.watch() }),
      });
      return own.viewer;
    },
  });
  async function discoverLocalRoute() {
    const instance = await instances.read();
    if (closed || !instance || instance.environmentId !== environmentId) return "unavailable";
    const endpoint = new URL(instance.endpoint);
    if (
      endpoint.protocol !== "ws:" ||
      endpoint.hostname !== "127.0.0.1" ||
      endpoint.pathname !== "/ws"
    )
      return "unavailable";
    endpoint.protocol = "http:";
    const discovered: Route = {
      environmentId,
      id: routeId,
      kind: "local",
      endpoint: endpoint.origin,
      status: { kind: "untested" },
    };
    await profile.saveLocalRoute(discovered);
  }
  await discoverLocalRoute();
  const bridge: NonNullable<ClientPlatformCapabilities["desktop"]> = {
    async connectRoute(input) {
      // The target, port and SSH profile come from the saved route that these two IDs select.
      if (input.environmentId !== environmentId || closed) return "unavailable";
      return routes.connect(input.routeId);
    },
    async focusThread(input) {
      if (
        closed ||
        input.environmentId !== environmentId ||
        input.threadId !== threadId ||
        !latest ||
        !viewer?.current()
      )
        throw Error("Thread unavailable");
      window.show();
      window.focus();
      return { kind: "done" };
    },
    async localEnvironment({ action }) {
      const outcome = await instances.action(action);
      if (action === "start" && outcome === "running") await discoverLocalRoute();
      return outcome;
    },
    async showNotification({ title, body, reminder }) {
      const key = reminder.key,
        obj = key.object;
      if (
        !latest ||
        !viewer?.current() ||
        key.environmentId !== environmentId ||
        key.threadId !== threadId ||
        key.ownerId !== profile.registration.principal.id ||
        key.databaseGeneration !== latest.head.databaseGeneration ||
        !latest.rows.some((r) =>
          obj.kind === "request"
            ? r.objectType === "todoRequest" &&
              r.value.id === obj.requestId &&
              r.value.body.kind === reminder.kind
            : r.objectType === "round" &&
              r.value.id === obj.roundId &&
              r.value.attempt.attemptId === obj.attemptId,
        )
      )
        throw Error("Unknown notification target");
      const claim = await profile.reminders.claim(reminder, window.isFocused() ? key : null);
      if (claim.present) {
        const notification = new Notification({ title, body });
        notification.once("show", () => {
          if (!closed) void profile.reminders.update(key, "confirmed");
        });
        notification.show();
      }
      return { kind: "done" };
    },
    async chooseAttachment() {
      const choice = await dialog.showOpenDialog(window, { properties: ["openFile"] });
      const path = choice.filePaths[0];
      if (choice.canceled || !path) return null;
      const file = await stat(path);
      if (!file.isFile()) throw Error("Expected an attachment file");
      const id = v.parse(AttachmentIdSchema, crypto.randomUUID());
      await profile.state.commit([
        { key: "attachment/" + id, value: new TextEncoder().encode(path) },
      ]);
      return { id, name: basename(path), byteLength: file.size };
    },
    async openProjectDirectory(input) {
      const project = latest?.rows.find(
        (row) => row.objectType === "project" && row.value.id === input.projectId,
      );
      if (
        !viewer?.current() ||
        input.environmentId !== environmentId ||
        project?.objectType !== "project" ||
        project.value.environmentId !== environmentId ||
        !project.value.root
      )
        throw Error("Local project directory unavailable");
      const error = await shell.openPath(project.value.root.realPath);
      if (error) throw Error("Could not open project directory");
      return { kind: "done" };
    },
    async openExternalLink({ url }) {
      const target = new URL(url);
      if (target.username || target.password || !["https:", "http:"].includes(target.protocol))
        throw Error("Invalid external URL");
      await shell.openExternal(target.href);
      return { kind: "done" };
    },
    async forwardDevelopmentPort() {
      return { kind: "unavailable", reason: "unsupported" };
    },
    async stopDevelopmentPortMapping() {
      return { kind: "done" };
    },
  };
  for (const method of Object.keys(DESKTOP_IPC) as DesktopMethod[])
    ipcMain.handle("kraka:" + method, (event, input: unknown) =>
      dispatchDesktop(
        method,
        event,
        closed || window.isDestroyed()
          ? null
          : {
              contents: window.webContents,
              mainFrame: window.webContents.mainFrame,
              url,
            },
        input,
        bridge,
      ),
    );
  let quitting = false,
    approved = false;
  app.on("before-quit", (event) => {
    if (approved) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    void (async () => {
      if (instances.ownsWriter()) {
        const choice = await dialog.showMessageBox({
          type: "question",
          message: "Quit Kraka and stop the local environment?",
          buttons: ["Keep running", "Quit"],
          defaultId: 0,
          cancelId: 0,
        });
        if (choice.response !== 1) {
          quitting = false;
          return;
        }
      }
      await instances.close();
      // Releasing a forward stops only its own SSH child. The remote daemon is not asked to stop.
      await routes.close();
      approved = true;
      app.quit();
    })();
  });
  window.on("close", (event) => {
    if (process.platform !== "darwin" && !approved && instances.ownsWriter()) {
      event.preventDefault();
      app.quit();
    }
  });
  const foreground = () => {
    viewer?.foreground();
    routes.foreground();
  };
  powerMonitor.on("resume", foreground);
  window.on("focus", foreground);
  window.on("closed", () => {
    closed = true;
    void routes.close().finally(() => profile.close());
    powerMonitor.off("resume", foreground);
    for (const method of Object.keys(DESKTOP_IPC)) ipcMain.removeHandler("kraka:" + method);
  });
  await window.loadURL(url);
  window.show();
}
const userData = app.commandLine.getSwitchValue("user-data-dir");
if (userData) app.setPath("userData", userData);
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
void app
  .whenReady()
  .then(launch)
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Desktop launch failed");
    app.exit(1);
  });
