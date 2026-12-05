import {
  chooseFiles,
  PictureUrls,
  pictureTypes,
  scaleWallpaper,
  type PictureSize,
} from "../design-system/appearance/pictures";
import { Store } from "../lib/store";
import type { Imported, Platform, Surface } from "./contract";
import { machinesFor } from "./work";
import {
  type KrakaBridge,
  type Opening,
  type ShellInfo,
  type WallpaperImage,
  applyPatch,
  isCommandId,
  isHostState,
  maxWallpapers,
  osOf,
  parseBehavior,
  parseKeymap,
  parseLayout,
  parsePreferences,
  quitChoiceOf,
  sameLanguage,
  sameLayout,
} from "@kraka/interface-core";

declare global {
  interface Window {
    readonly kraka?: KrakaBridge;
  }
}

export async function desktopMachineList(
  bridge: KrakaBridge,
  opening: Opening,
): Promise<Platform["machines"]> {
  if (process.env.NODE_ENV !== "production" && process.env.KRAKA_WEB_WORK !== "live")
    return machinesFor(opening.info.language.language, null, { kind: "this" }, { kind: "desktop" });
  const [{ desktopHub }, { desktopLink }, { liveWork }, { desktopMachines }] = await Promise.all([
    import("./live/desktop-hub"),
    import("./live/desktop-link"),
    import("./live/live-platform"),
    import("./machines/desktop-machines"),
  ]);
  const hub = desktopHub(bridge.work);
  return desktopMachines(
    hub,
    (machine) => {
      const link = desktopLink(hub.channel(machine));
      return { link, scope: liveWork(link) };
    },
    opening.info.version,
  );
}

function surfaceOf(info: ShellInfo): Surface {
  return { material: info.material, materials: info.materials, accent: info.accent };
}

async function bytesOf(picture: Blob): Promise<Uint8Array> {
  return new Uint8Array(await picture.arrayBuffer());
}

export function desktopPlatform(
  bridge: KrakaBridge,
  opening: Opening,
  machines: Platform["machines"],
): Platform {
  const { info } = opening;
  const saved = new Store(parsePreferences(opening.preferences));
  const surface = new Store(surfaceOf(info));
  const language = new Store(info.language);
  const host = new Store(opening.host);
  const keys = new Store(parseKeymap(opening.keys));
  let keysPending = 0;
  const behavior = new Store(parseBehavior(opening.behavior));
  let behaviorPending = 0;
  const quitChoice = new Store(quitChoiceOf(opening.quit) ?? "ask");
  let quitPending = 0;
  const notesBlocked = new Store(false);
  const opens = new Map<number, () => void>();
  let lastToken = 0;
  const urls = new PictureUrls();
  const asked = new Set<string>();
  let layout = parseLayout(opening.layout);
  let pending = 0;

  bridge.onAppearance((value) => {
    if (pending === 0) {
      saved.set(parsePreferences(value));
    }
  });
  bridge.onBehavior((value) => {
    if (behaviorPending === 0) {
      behavior.set(parseBehavior(value));
    }
  });
  bridge.onQuit((choice) => {
    if (quitPending === 0) {
      quitChoice.set(choice);
    }
  });
  bridge.onNoteShown((shown) => {
    notesBlocked.set(!shown);
  });
  bridge.onNoteOpened((token) => {
    const open = opens.get(token);
    opens.delete(token);
    open?.();
  });
  bridge.onKeys((value) => {
    if (keysPending === 0) {
      keys.set(parseKeymap(value));
    }
  });
  bridge.onInfo((next) => {
    surface.set(surfaceOf(next));
    if (!sameLanguage(language.get(), next.language)) {
      language.set(next.language);
    }
  });
  bridge.onHost((state) => {
    if (isHostState(state)) {
      host.set(state);
      if (state === "ready") {
        asked.clear();
      }
    }
  });

  const fetchPicture = (image: WallpaperImage, size: PictureSize): void => {
    const key = `${image.id}.${size}`;
    if (asked.has(key)) {
      return;
    }
    asked.add(key);
    bridge.wallpaper(image.id, size).then(
      (bytes) => {
        if (bytes !== null) {
          urls.set(
            image.id,
            size,
            new Blob([new Uint8Array(bytes)], { type: pictureTypes[image.format] }),
          );
        }
      },
      () => {
        asked.delete(key);
      },
    );
  };

  const add = async (files: readonly File[]): Promise<Imported> => {
    let added = 0;
    for (const file of files) {
      const library = saved.get().wallpaper.images;
      const known = new Set(library.map((image) => image.checksum));
      const scaled = library.length < maxWallpapers ? await scaleWallpaper(file, known) : null;
      if (scaled === null) {
        continue;
      }
      const { image, pictures } = scaled;
      const result = await bridge.addWallpaper({
        image,
        full: await bytesOf(pictures.full),
        thumb: await bytesOf(pictures.thumb),
      });
      saved.set(parsePreferences(result.preferences));
      if (result.added) {
        asked.add(`${image.id}.full`).add(`${image.id}.thumb`);
        urls.set(image.id, "full", pictures.full);
        urls.set(image.id, "thumb", pictures.thumb);
        added += 1;
      }
    }
    return { added, skipped: files.length - added };
  };

  return {
    kind: "desktop",
    os: osOf(info.platform),
    version: info.version,
    host,
    relaunch: () => {
      bridge.relaunch();
    },
    preferences: saved,
    surface,
    update: async (patch) => {
      saved.set(applyPatch(saved.get(), patch));
      pending += 1;
      try {
        const result = await bridge.updateAppearance(patch);
        if (pending === 1) {
          saved.set(parsePreferences(result));
        }
      } catch (error) {
        saved.set(parsePreferences((await bridge.open()).preferences));
        throw error;
      } finally {
        pending -= 1;
      }
    },
    language,
    setLanguage: async (choice) => {
      const next = await bridge.setLanguage(choice);
      if (!sameLanguage(language.get(), next)) {
        language.set(next);
      }
    },
    layout,
    saveLayout: (next) => {
      if (!sameLayout(next, layout)) {
        layout = next;
        bridge.saveLayout(next);
      }
    },
    keys,
    setKeys: async (next) => {
      keys.set(next);
      keysPending += 1;
      try {
        const saved = await bridge.setKeys(next);
        if (keysPending === 1) {
          keys.set(parseKeymap(saved));
        }
      } catch (error) {
        keys.set(parseKeymap((await bridge.open()).keys));
        throw error;
      } finally {
        keysPending -= 1;
      }
    },
    captureKeys: (on) => {
      bridge.captureKeys(on);
    },
    behavior,
    setBehavior: async (next) => {
      behavior.set(next);
      behaviorPending += 1;
      try {
        const saved = await bridge.setBehavior(next);
        if (behaviorPending === 1) {
          behavior.set(parseBehavior(saved));
        }
      } catch (error) {
        behavior.set(parseBehavior((await bridge.open()).behavior));
        throw error;
      } finally {
        behaviorPending -= 1;
      }
    },
    quit: {
      choice: quitChoice,
      set: async (next) => {
        quitChoice.set(next);
        quitPending += 1;
        try {
          const saved = await bridge.setQuit(next);
          if (quitPending === 1) {
            quitChoice.set(saved);
          }
        } catch (error) {
          quitChoice.set(quitChoiceOf((await bridge.open()).quit) ?? "ask");
          throw error;
        } finally {
          quitPending -= 1;
        }
      },
    },
    notify: (note, open) => {
      lastToken += 1;
      opens.set(lastToken, open);
      for (const token of opens.keys()) {
        if (opens.size <= 64) {
          break;
        }
        opens.delete(token);
      }
      bridge.notify({ title: note.title, body: note.body, token: lastToken });
    },
    allowNotes: () => Promise.resolve("granted"),
    notesBlocked,
    openNoteSettings:
      info.platform === "darwin" || info.platform === "win32"
        ? () => {
            bridge.openNoteSettings();
          }
        : null,
    setWorking: (busy) => {
      bridge.setWorking(busy);
    },
    wallpapers: {
      choose: async () => add(await chooseFiles()),
      add,
      remove: async (id) => {
        saved.set(parsePreferences(await bridge.removeWallpaper(id)));
        urls.drop([id]);
      },
      clear: async () => {
        const ids = saved.get().wallpaper.images.map((image) => image.id);
        saved.set(parsePreferences(await bridge.clearWallpapers()));
        urls.drop(ids);
      },
      url: (image, size) => {
        const url = urls.url(image.id, size);
        if (url === null) {
          fetchPicture(image, size);
        }
        return url;
      },
      revision: urls.revision,
    },
    machines,
    openLink: (url) => {
      bridge.openLink(url);
    },
    copyText: (text) => navigator.clipboard.writeText(text),
    folders: {
      choose: (start) => bridge.chooseFolder(start),
      dropped: (file) => bridge.droppedPath(file),
    },
    onCommand: (listener) =>
      bridge.onCommand((id) => {
        if (isCommandId(id)) {
          listener(id);
        }
      }),
    onZoom: (listener) => bridge.onZoom(listener),
  };
}
