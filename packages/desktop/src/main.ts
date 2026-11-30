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
} from "@kraka/protocol";
import { readDeviceSetting, type ClientPlatformCapabilities } from "@kraka/client-runtime";
import { dispatchDesktop, type DesktopMethod } from "./bridge";
import { desktopWorkHost, launchLink } from "./work-host";

// Private to the main process. No renderer can subscribe to this emitter.
const observed = (record: object) => void app.emit("kraka:host-observation", record);
// Links and open requests report on their own private channel, apart from the route records.
const linked = (record: object) => void app.emit("kraka:link-observation", record);

async function launch(initialLink: string | null) {
  const appDir = app.getAppPath();
  const prefix = join(appDir, "..");
  const stateDir = app.commandLine.getSwitchValue("state-dir");
  if (!stateDir) throw Error("Missing environment state directory");
  const sshConfig = app.commandLine.getSwitchValue("ssh-config");
  let shown: BrowserWindow | undefined;
  let url = "";
  // One pending acceptance per request ID. The preload answers after it showed the project.
  const accepting = new Map<string, () => void>();
  const usable = (window: BrowserWindow | undefined): window is BrowserWindow =>
    !!window && !window.isDestroyed();
  const host = await desktopWorkHost({
    userData: app.getPath("userData"),
    stateDir,
    launcher: async () => (await readActiveRelease(prefix)).launcher,
    ...(sshConfig && { sshConfig }),
    initialLink,
    switches: () => ({
      environmentId: v.parse(EnvironmentIdSchema, app.commandLine.getSwitchValue("environment-id")),
      threadId: v.parse(ThreadIdSchema, app.commandLine.getSwitchValue("thread-id")),
    }),
    observed,
    linked,
    window: {
      async load(target) {
        if (!usable(shown)) return;
        const document = pathToFileURL(join(appDir, "thread.html"));
        document.search = new URLSearchParams(target).toString();
        url = document.href;
        await shown.loadURL(url);
      },
      installed(record) {
        if (usable(shown)) shown.webContents.send("kraka:installed", record);
      },
      projectOpened(opened) {
        return new Promise<void>((resolve, reject) => {
          if (!usable(shown)) return reject(Error("No work window"));
          accepting.set(opened.requestId, () => {
            accepting.delete(opened.requestId);
            resolve();
          });
          shown.webContents.send("kraka:project-opened", opened);
        });
      },
      focus() {
        if (!usable(shown)) return;
        shown.show();
        shown.focus();
      },
    },
  });
  const { instances } = host;
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      defaultFontSize: readDeviceSetting(
        await host.target().profile.deviceSettings.read("fontSize"),
      ).value,
      preload: join(appDir, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  shown = window;
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  // The main process alone moves the window, and only to its own page of the current target.
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  ipcMain.on("kraka:project-accepted", (event, requestId: unknown) => {
    // Only the window's own page of the current target can accept a project.
    if (
      typeof requestId !== "string" ||
      host.closed ||
      window.isDestroyed() ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame?.url !== url
    )
      return;
    accepting.get(requestId)?.();
  });
  const bridge: NonNullable<ClientPlatformCapabilities["desktop"]> = {
    async connectRoute(input) {
      // The target, port and SSH profile come from the saved route that these two IDs select.
      const target = host.target();
      if (input.environmentId !== target.environmentId || host.closed) return "unavailable";
      return target.routes.connect(input.routeId);
    },
    async focusThread(input) {
      const target = host.target();
      if (
        host.closed ||
        input.environmentId !== target.environmentId ||
        input.threadId !== target.threadId ||
        !target.live()
      )
        throw Error("Thread unavailable");
      window.show();
      window.focus();
      return { kind: "done" };
    },
    async localEnvironment({ action }) {
      const outcome = await instances.action(action);
      if (action === "start" && outcome === "running") await host.discoverLocalRoute();
      return outcome;
    },
    async showNotification({ title, body, reminder }) {
      const key = reminder.key,
        obj = key.object;
      const target = host.target();
      const { profile } = target,
        latest = target.latest();
      if (
        !latest ||
        !target.live() ||
        key.environmentId !== target.environmentId ||
        key.threadId !== target.threadId ||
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
          if (!host.closed && !target.closed) void profile.reminders.update(key, "confirmed");
        });
        notification.show();
      }
      return { kind: "done" };
    },
    async chooseAttachment() {
      const { profile } = host.target();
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
      const target = host.target();
      const project = target
        .latest()
        ?.rows.find((row) => row.objectType === "project" && row.value.id === input.projectId);
      if (
        !target.live() ||
        input.environmentId !== target.environmentId ||
        project?.objectType !== "project" ||
        project.value.environmentId !== target.environmentId ||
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
        host.closed || window.isDestroyed()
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
  // A later launch hands its link to this process and ends. macOS delivers a link as an event.
  const secondInstance = (_event: unknown, argv: string[], _cwd: string, data: unknown) => {
    const handed =
      typeof data === "object" && data !== null && "link" in data && typeof data.link === "string"
        ? data.link
        : launchLink(argv);
    if (handed) void host.links.route(handed, "running");
    else if (!window.isDestroyed()) {
      window.show();
      window.focus();
    }
  };
  const openUrl = (event: { preventDefault(): void }, link: string) => {
    event.preventDefault();
    void host.links.route(link, "running");
  };
  app.on("second-instance", secondInstance);
  app.on("open-url", openUrl);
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
      await host.close();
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
  const foreground = () => host.target().routes.foreground();
  powerMonitor.on("resume", foreground);
  window.on("focus", foreground);
  window.on("closed", () => {
    void host.close();
    powerMonitor.off("resume", foreground);
    app.off("second-instance", secondInstance);
    app.off("open-url", openUrl);
    ipcMain.removeAllListeners("kraka:project-accepted");
    for (const method of Object.keys(DESKTOP_IPC)) ipcMain.removeHandler("kraka:" + method);
  });
  await host.load();
  window.show();
  // The window can accept a project from here on, so the local endpoint opens last.
  await host.listen();
}
const userData = app.commandLine.getSwitchValue("user-data-dir");
if (userData) app.setPath("userData", userData);
const initialLink = launchLink(process.argv.slice(1));
// One host per profile. A second launch passes its link to the first and leaves without a window.
if (!app.requestSingleInstanceLock({ link: initialLink })) app.quit();
else {
  // An unpackaged run leaves the host's scheme associations as they are.
  if (app.isPackaged) app.setAsDefaultProtocolClient("kraka");
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  void app
    .whenReady()
    .then(() => launch(initialLink))
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : "Desktop launch failed");
      app.exit(1);
    });
}
