import {
  addImages,
  applyPatch,
  clearImages,
  maxWallpapers,
  removeImage,
} from "@kraka/interface-core";
import type { Call, CallName, Results, Settings } from "../settings-protocol";
import { privateDir } from "./files";
import { SettingsFile } from "./settings-file";
import { matches, WallpaperFiles } from "./wallpaper-files";

export class Host {
  readonly #settings: SettingsFile;
  readonly #wallpapers: WallpaperFiles;

  private constructor(settings: SettingsFile, wallpapers: WallpaperFiles) {
    this.#settings = settings;
    this.#wallpapers = wallpapers;
  }

  static async open(desk: string): Promise<Host> {
    await privateDir(desk);
    const settings = await SettingsFile.open(desk);
    const wallpapers = await WallpaperFiles.open(desk, settings.value.appearance.wallpaper.images);
    return new Host(settings, wallpapers);
  }

  get settings(): Settings {
    return this.#settings.value;
  }

  async answer(call: Call): Promise<Results[CallName]> {
    const current = this.#settings.value;
    switch (call.name) {
      case "appearance.update": {
        const appearance = applyPatch(current.appearance, call.patch);
        await this.#settings.change({ ...current, appearance });
        return appearance;
      }
      case "language.set":
        await this.#settings.change({ ...current, language: call.choice });
        return call.choice;
      case "layout.save":
        await this.#settings.change({ ...current, layout: call.layout });
        return call.layout;
      case "keys.set":
        await this.#settings.change({ ...current, keys: call.keys });
        return call.keys;
      case "behavior.set":
        await this.#settings.change({ ...current, behavior: call.behavior });
        return call.behavior;
      case "quit.set":
        await this.#settings.change({ ...current, quit: call.choice });
        return call.choice;
      case "wallpaper.add": {
        const library = current.appearance.wallpaper.images;
        const known = library.some(
          (image) => image.id === call.image.id || image.checksum === call.image.checksum,
        );
        const fits = matches(call.image, call.full) && matches(call.image, call.thumb);
        if (known || !fits || library.length >= maxWallpapers) {
          return { preferences: current.appearance, added: false };
        }
        await this.#wallpapers.put(call.image, call.full, call.thumb);
        const appearance = addImages(current.appearance, [call.image]);
        await this.#settings.change({ ...current, appearance });
        return { preferences: appearance, added: true };
      }
      case "wallpaper.remove": {
        const gone = current.appearance.wallpaper.images.filter((image) => image.id === call.id);
        const appearance =
          gone.length === 0 ? current.appearance : removeImage(current.appearance, call.id);
        await this.#settings.change({ ...current, appearance });
        await this.#wallpapers.remove(gone);
        return appearance;
      }
      case "wallpaper.clear": {
        const gone = current.appearance.wallpaper.images;
        const appearance = clearImages(current.appearance);
        await this.#settings.change({ ...current, appearance });
        await this.#wallpapers.remove(gone);
        return appearance;
      }
      case "wallpaper.read": {
        const image = current.appearance.wallpaper.images.find((known) => known.id === call.id);
        return image === undefined ? null : this.#wallpapers.read(image, call.size);
      }
    }
  }
}
