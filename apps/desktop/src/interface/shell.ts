import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeTheme,
  Notification,
  powerSaveBlocker,
  type OpenDialogOptions,
  type WebContents,
} from "electron";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { parseThreadLink } from "@kraka/client-runtime";
import { desktopOpenEndpoint } from "@kraka/client-runtime/desktop-open";
import {
  type LanguageState,
  type Preferences,
  type ShellInfo,
  type Text,
  channel,
  languageState,
  noKeys,
  osOf,
  texts,
} from "@kraka/interface-core";
import { desktopOpenReceiver, listenDesktopOpen } from "../open-receiver";
import { backgroundWords } from "./background";
import { appUserModelId, focusesOnNoteClick } from "./platform-plan";
import { Presence } from "./presence";
import { linkRoute } from "./thread-links";
import { parseSettings, type Settings } from "./settings-protocol";
import { registerBridge } from "./shell-bridge";
import { Core } from "./settings-process";
import { deskDir, deskOf } from "./desk";
import { openLink, openNoteSettings } from "./links";
import { log } from "./log";
import { applicationMenu, menuSetup, textMenu, type MenuActions } from "./menu";
import { configureSessions, entry, harden, registerScheme } from "./session";
import { currentLook, sameLook, watchLook, type Look } from "./surface";
import { Windows } from "./windows";
import { startWorkBridge } from "./work-bridge";
import { WindowsFile } from "./windows-file";

export function startInterface(): void {
  const debugging = ["remote-debugging-port", "remote-debugging-pipe"];
  const os = osOf(process.platform);
  let language: LanguageState = languageState("system", []);
  const links: string[] = [];
  let follow = (link: string): void => {
    links.push(link);
  };
  let allClosed = (): void => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  };

  function words(): Text {
    return texts[language.language];
  }

  if (APP_BUILD !== "release") {
    if (process.platform === "darwin") {
      app.commandLine.appendSwitch("use-mock-keychain");
    }
  } else if (debugging.some((name) => app.commandLine.hasSwitch(name))) {
    log("error", "refusing to start with a remote debugging switch");
    app.exit(1);
  }

  const override = APP_BUILD === "release" ? undefined : process.env["KRAKA_DESKTOP_DIR"];
  const desk = deskOf(
    override === undefined || override === ""
      ? deskDir(
          {
            platform: process.platform,
            appData: app.getPath("appData"),
            localAppData: process.env["LOCALAPPDATA"],
            home: app.getPath("home"),
          },
          APP_BUILD === "release",
        )
      : path.resolve(override),
  );
  mkdirSync(desk.dir, { recursive: true, mode: 0o700 });
  app.setPath("userData", desk.chromium);
  app.setPath("sessionData", desk.chromium);
  app.setPath("crashDumps", desk.crashes);
  rmSync(desk.crashes, { recursive: true, force: true });

  function ready(): void {
    let settings: Settings = parseSettings(null);
    language = languageState(settings.language, app.getPreferredSystemLanguages());

    configureSessions(path.join(app.getAppPath(), "renderer"));
    nativeTheme.themeSource = settings.appearance.mode;
    let look: Look = currentLook(settings.appearance);
    const windows = new Windows(new WindowsFile(desk.windows), look);

    const info = (): ShellInfo => ({
      version: app.getVersion(),
      platform: process.platform,
      material: look.material,
      materials: look.materials,
      accent: look.accent,
      language,
    });
    const refresh = (): void => {
      const next = currentLook(settings.appearance);
      if (!sameLook(next, look)) {
        look = next;
        windows.setLook(next);
        windows.send(channel.infoChanged, info());
      }
    };
    watchLook(refresh);

    const menuActions: MenuActions = {
      command: (window, id) => {
        window.webContents.send(channel.command, id);
      },
      zoom: (window, change) => {
        windows.zoom(window, change);
      },
      reload: (window) => {
        void window.loadURL(entry);
      },
    };
    const showMenu = (): void => {
      Menu.setApplicationMenu(applicationMenu(menuSetup(words(), os, settings.keys), menuActions));
    };
    const working = new Set<WebContents>();
    const watched = new WeakSet<WebContents>();
    let blocker: number | null = null;
    const holdAwake = (): void => {
      const wanted =
        settings.behavior.keepAwake && [...working].some((contents) => !contents.isDestroyed());
      if (wanted && blocker === null) {
        blocker = powerSaveBlocker.start("prevent-app-suspension");
      } else if (!wanted && blocker !== null) {
        powerSaveBlocker.stop(blocker);
        blocker = null;
      }
    };
    const notes = new Set<Notification>();
    let retext = (): void => undefined;
    const adopt = (next: Settings): void => {
      settings = next;
      if (nativeTheme.themeSource !== next.appearance.mode) {
        nativeTheme.themeSource = next.appearance.mode;
      }
      language = languageState(next.language, app.getPreferredSystemLanguages());
      showMenu();
      refresh();
      holdAwake();
      retext();
    };

    const core = new Core(path.join(app.getAppPath(), "settings-host.cjs"), desk.dir, {
      state: (state) => {
        windows.send(channel.hostChanged, state);
      },
      ready: (loaded) => {
        adopt(loaded);
        windows.send(channel.appearanceChanged, loaded.appearance);
        windows.send(channel.quitChanged, loaded.quit);
        windows.send(channel.infoChanged, info());
      },
    });
    const publish = (appearance: Preferences, sender: WebContents): Preferences => {
      adopt({ ...settings, appearance });
      windows.send(channel.appearanceChanged, appearance, sender);
      return appearance;
    };

    registerBridge({
      isWindow: (contents) => windows.has(contents),
      open: (sender) => ({
        info: info(),
        host: core.state,
        preferences: settings.appearance,
        layout: settings.layout,
        keys: settings.keys,
        behavior: settings.behavior,
        quit: settings.quit,
        route: windows.route(sender),
      }),
      relaunch: () => {
        app.relaunch();
        app.quit();
      },
      updateAppearance: async (patch, sender) =>
        publish(await core.request({ name: "appearance.update", patch }), sender),
      setLanguage: async (choice) => {
        adopt({ ...settings, language: await core.request({ name: "language.set", choice }) });
        windows.send(channel.infoChanged, info());
        return language;
      },
      setKeys: async (keys, sender) => {
        const saved = await core.request({ name: "keys.set", keys });
        adopt({ ...settings, keys: saved });
        windows.send(channel.keysChanged, saved, sender);
        return saved;
      },
      setBehavior: async (behavior, sender) => {
        const saved = await core.request({ name: "behavior.set", behavior });
        adopt({ ...settings, behavior: saved });
        windows.send(channel.behaviorChanged, saved, sender);
        return saved;
      },
      setQuit: async (choice, sender) => {
        const saved = await core.request({ name: "quit.set", choice });
        settings = { ...settings, quit: saved };
        windows.send(channel.quitChanged, saved, sender);
        return saved;
      },
      notify: (note, sender) => {
        if (!Notification.isSupported()) {
          return;
        }
        const shown = new Notification({ title: note.title, body: note.body, silent: true });
        notes.add(shown);
        shown.on("close", () => {
          notes.delete(shown);
        });
        shown.on("show", () => {
          if (!sender.isDestroyed()) {
            sender.send(channel.noteShown, true);
          }
        });
        shown.on("failed", () => {
          notes.delete(shown);
          if (!sender.isDestroyed()) {
            sender.send(channel.noteShown, false);
          }
        });
        shown.on("click", () => {
          notes.delete(shown);
          const window = BrowserWindow.fromWebContents(sender);
          if (window === null || window.isDestroyed()) {
            return;
          }
          if (window.isMinimized()) {
            window.restore();
          }
          window.show();
          window.focus();
          if (focusesOnNoteClick(process.platform)) {
            app.focus({ steal: true });
          }
          sender.send(channel.noteOpened, note.token);
        });
        shown.show();
      },
      openNoteSettings,
      setWorking: (busy, sender) => {
        if (busy) {
          working.add(sender);
          if (!watched.has(sender)) {
            watched.add(sender);
            sender.once("destroyed", () => {
              working.delete(sender);
              holdAwake();
            });
          }
        } else {
          working.delete(sender);
        }
        holdAwake();
      },
      saveLayout: (layout) => {
        core.request({ name: "layout.save", layout }).then(
          (saved) => {
            settings = { ...settings, layout: saved };
          },
          () => undefined,
        );
      },
      addWallpaper: async (picture, sender) => {
        const result = await core.request({ name: "wallpaper.add", ...picture });
        publish(result.preferences, sender);
        return result;
      },
      removeWallpaper: async (id, sender) =>
        publish(await core.request({ name: "wallpaper.remove", id }), sender),
      clearWallpapers: async (sender) =>
        publish(await core.request({ name: "wallpaper.clear" }), sender),
      wallpaper: (id, size) => core.request({ name: "wallpaper.read", id, size }),
      openLink,
      setAttentionCount: (count) => {
        app.setBadgeCount(count);
      },
      chooseFolder: async (sender, start) => {
        const window = BrowserWindow.fromWebContents(sender);
        const options: OpenDialogOptions = {
          properties: ["openDirectory", "createDirectory"],
          ...(start === null ? {} : { defaultPath: start }),
        };
        const chosen =
          window === null
            ? await dialog.showOpenDialog(options)
            : await dialog.showOpenDialog(window, options);
        return chosen.canceled ? null : (chosen.filePaths[0] ?? null);
      },
    });
    showMenu();
    const presence = new Presence({
      words: () => backgroundWords(language.language, os),
      notifyMode: () => settings.behavior.notify,
      quitChoice: () => settings.quit,
      rememberQuit: async (choice) => {
        const saved = await core.request({ name: "quit.set", choice });
        settings = { ...settings, quit: saved };
        windows.send(channel.quitChanged, saved);
      },
      show: (route) => {
        windows.show(route);
      },
      focused: () => BrowserWindow.getFocusedWindow() !== null,
    });
    const work = startWorkBridge({
      desk: desk.dir,
      isWindow: (contents) => windows.has(contents),
      listed: (machine, rows) => {
        presence.listed(machine, rows);
      },
      removed: (machine) => {
        presence.forgetMachine(machine);
      },
    });
    presence.attach(work);
    retext = () => {
      presence.retext();
    };
    allClosed = () => {
      presence.lastWindowClosed();
    };
    app.on("browser-window-created", () => {
      presence.windowOpened();
    });
    app.on("browser-window-focus", () => {
      work.foreground();
    });
    const route = (link: string): void => {
      void work.loaded().then(() => {
        let path: string | null = null;
        try {
          path = linkRoute(parseThreadLink(link), work.machineOf);
        } catch {
          log("error", "ignored a link the app does not open");
        }
        windows.show(path);
      });
    };
    const opening = desktopOpenReceiver({
      projects: async () => {
        const environmentId = work.environment();
        return environmentId === null
          ? null
          : work.projects().filter((project) => project.environmentId === environmentId);
      },
      accept: async (opened) => {
        windows.show(`/new/${encodeURIComponent(opened.projectId)}`);
      },
    });
    const listening = listenDesktopOpen(desktopOpenEndpoint(process.env), opening.handle).catch(
      () => {
        log("error", "the open endpoint is unavailable");
        return null;
      },
    );

    app.on("second-instance", (_event, argv) => {
      const link = argv.find((arg) => /^kraka:/i.test(arg));
      if (link === undefined) {
        windows.focus();
      } else {
        follow(link);
      }
    });
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        windows.reopen();
      }
    });
    let leaving = false;
    let deciding = false;
    app.on("before-quit", (event) => {
      if (leaving) {
        return;
      }
      event.preventDefault();
      if (deciding) {
        return;
      }
      deciding = true;
      void presence
        .decideQuit()
        .catch(() => "cancel" as const)
        .then((decision) => {
          deciding = false;
          if (decision === "cancel") {
            return;
          }
          leaving = true;
          presence.close();
          void Promise.all([
            windows.quit(),
            core.stop(),
            work.close(),
            listening.then((open) => open?.close()),
          ]).finally(() => {
            app.quit();
          });
        });
    });
    void core.start().then(() => {
      windows.restore();
      follow = route;
      for (const link of links.splice(0)) {
        route(link);
      }
    });
  }

  const modelId = appUserModelId(process.platform);
  if (modelId !== null) {
    app.setAppUserModelId(modelId);
  }
  if (app.requestSingleInstanceLock()) {
    if (app.isPackaged) {
      app.setAsDefaultProtocolClient("kraka");
    }
    const launched = process.argv.find((arg) => /^kraka:/i.test(arg));
    if (launched !== undefined) {
      links.push(launched);
    }
    app.on("open-url", (event, link) => {
      event.preventDefault();
      follow(link);
    });
    registerScheme();
    app.enableSandbox();
    app.on("web-contents-created", (_event, contents) => {
      harden(contents);
      textMenu(contents, () => menuSetup(words(), os, noKeys));
    });
    app.on("window-all-closed", () => {
      allClosed();
    });
    void app.whenReady().then(ready);
  } else {
    app.quit();
  }
}
