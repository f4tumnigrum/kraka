import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import {
  type PictureSize,
  type WallpaperImage,
  decodable,
  imageHeader,
} from "@kraka/interface-core";
import { privateDir, sweep, writeAtomic } from "./files";

function fileName(image: WallpaperImage, size: PictureSize): string {
  return size === "thumb" ? `${image.id}.thumb.${image.format}` : `${image.id}.${image.format}`;
}

function fileNames(image: WallpaperImage): string[] {
  return [fileName(image, "full"), fileName(image, "thumb")];
}

export function matches(image: WallpaperImage, bytes: Uint8Array): boolean {
  const header = imageHeader(bytes);
  return header !== null && header.format === image.format && decodable(header);
}

export class WallpaperFiles {
  readonly #dir: string;

  private constructor(dir: string) {
    this.#dir = dir;
  }

  static async open(desk: string, library: readonly WallpaperImage[]): Promise<WallpaperFiles> {
    const dir = path.join(desk, "wallpapers");
    await privateDir(dir);
    await sweep(dir);
    const kept = new Set(library.flatMap(fileNames));
    const present = await readdir(dir).catch((): string[] => []);
    await Promise.all(
      present
        .filter((name) => !kept.has(name))
        .map((name) => rm(path.join(dir, name), { force: true, recursive: true })),
    );
    return new WallpaperFiles(dir);
  }

  async put(image: WallpaperImage, full: Uint8Array, thumb: Uint8Array): Promise<void> {
    await writeAtomic(path.join(this.#dir, fileName(image, "thumb")), thumb);
    await writeAtomic(path.join(this.#dir, fileName(image, "full")), full);
  }

  async read(image: WallpaperImage, size: PictureSize): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(path.join(this.#dir, fileName(image, size))));
    } catch {
      return null;
    }
  }

  async remove(images: readonly WallpaperImage[]): Promise<void> {
    const names = images.flatMap(fileNames);
    await Promise.all(names.map((name) => rm(path.join(this.#dir, name), { force: true })));
  }
}
