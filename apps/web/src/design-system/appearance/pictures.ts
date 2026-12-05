import { newId } from "../../lib/id";
import { Store } from "../../lib/store";
import type { Readable } from "../../platform/contract";
import {
  type WallpaperImage,
  decodable,
  fingerprint,
  fitted,
  imageHeader,
  imageName,
  maxImageBytes,
  thumbnailWidth,
  wallpaperSide,
} from "@kraka/interface-core";

export interface Pictures {
  readonly full: Blob;
  readonly thumb: Blob;
}

export interface Scaled {
  readonly image: WallpaperImage;
  readonly pictures: Pictures;
}

export const pictureTypes = { png: "image/png", jpg: "image/jpeg" } as const;

async function scaled(
  bitmap: ImageBitmap,
  side: number,
  type: string,
  quality: number,
): Promise<Blob> {
  const { width, height } = fitted(bitmap.width, bitmap.height, side);
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("images cannot be drawn here");
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas.convertToBlob({ type, quality });
}

export async function scaleWallpaper(
  file: File,
  known: ReadonlySet<string>,
): Promise<Scaled | null> {
  if (file.size === 0 || file.size > maxImageBytes) {
    return null;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const header = imageHeader(bytes);
  const checksum = fingerprint(bytes);
  if (header === null || !decodable(header) || known.has(checksum)) {
    return null;
  }
  const type = pictureTypes[header.format];
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes], { type }));
  } catch {
    return null;
  }
  try {
    const pictures: Pictures = {
      full: await scaled(bitmap, wallpaperSide, type, 0.9),
      thumb: await scaled(bitmap, thumbnailWidth, type, 0.82),
    };
    const size = fitted(bitmap.width, bitmap.height, wallpaperSide);
    return {
      image: { id: newId(), name: imageName(file.name), format: header.format, ...size, checksum },
      pictures,
    };
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

export function chooseFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = "image/png,image/jpeg";
    input.addEventListener("change", () => {
      resolve([...(input.files ?? [])]);
    });
    input.addEventListener("cancel", () => {
      resolve([]);
    });
    input.click();
  });
}

export type PictureSize = keyof Pictures;

export class PictureUrls {
  readonly #urls = new Map<string, string>();
  readonly #revision = new Store(0);

  get revision(): Readable<number> {
    return this.#revision;
  }

  url(id: string, size: PictureSize): string | null {
    return this.#urls.get(`${id}.${size}`) ?? null;
  }

  set(id: string, size: PictureSize, picture: Blob): void {
    const key = `${id}.${size}`;
    const previous = this.#urls.get(key);
    if (previous !== undefined) {
      URL.revokeObjectURL(previous);
    }
    this.#urls.set(key, URL.createObjectURL(picture));
    this.#revision.set(this.#revision.get() + 1);
  }

  drop(ids: readonly string[]): void {
    for (const id of ids) {
      for (const size of ["full", "thumb"] as const) {
        const key = `${id}.${size}`;
        const url = this.#urls.get(key);
        if (url !== undefined) {
          URL.revokeObjectURL(url);
          this.#urls.delete(key);
        }
      }
    }
  }
}
