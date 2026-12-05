import { PictureUrls, scaleWallpaper, type Pictures } from "../design-system/appearance/pictures";
import { type WallpaperImage, brand, maxWallpapers } from "@kraka/interface-core";

const databaseName = brand.id;
const storeName = "wallpapers";

export interface Batch {
  readonly images: readonly WallpaperImage[];
  readonly skipped: number;
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => {
      resolve(request.result);
    });
    request.addEventListener("error", () => {
      reject(request.error ?? new Error("the wallpaper store failed"));
    });
  });
}

async function openDatabase(): Promise<IDBDatabase | null> {
  try {
    const request = indexedDB.open(databaseName, 1);
    request.addEventListener("upgradeneeded", () => {
      request.result.createObjectStore(storeName);
    });
    return await done(request);
  } catch {
    return null;
  }
}

export class BrowserWallpapers {
  readonly urls = new PictureUrls();
  readonly #database: IDBDatabase | null;

  private constructor(database: IDBDatabase | null) {
    this.#database = database;
  }

  static async open(): Promise<BrowserWallpapers> {
    return new BrowserWallpapers(await openDatabase());
  }

  async load(library: readonly WallpaperImage[]): Promise<void> {
    const database = this.#database;
    if (database === null) {
      return;
    }
    await Promise.all(
      library
        .filter((image) => this.urls.url(image.id, "full") === null)
        .map(async (image) => {
          try {
            const request = database
              .transaction(storeName, "readonly")
              .objectStore(storeName)
              .get(image.id);
            const stored = (await done(request)) as Partial<Pictures> | undefined;
            if (stored?.full instanceof Blob && stored.thumb instanceof Blob) {
              this.#show(image.id, { full: stored.full, thumb: stored.thumb });
            }
          } catch {
            return;
          }
        }),
    );
  }

  async store(files: readonly File[], library: readonly WallpaperImage[]): Promise<Batch> {
    const known = new Set(library.map((image) => image.checksum));
    const images: WallpaperImage[] = [];
    let skipped = 0;
    for (const file of files) {
      const room = library.length + images.length < maxWallpapers;
      const scaled = room ? await scaleWallpaper(file, known) : null;
      if (scaled === null) {
        skipped += 1;
        continue;
      }
      if (this.#database !== null) {
        const objects = this.#database.transaction(storeName, "readwrite").objectStore(storeName);
        await done(objects.put(scaled.pictures, scaled.image.id));
      }
      this.#show(scaled.image.id, scaled.pictures);
      known.add(scaled.image.checksum);
      images.push(scaled.image);
    }
    return { images, skipped };
  }

  #show(id: string, pictures: Pictures): void {
    this.urls.set(id, "full", pictures.full);
    this.urls.set(id, "thumb", pictures.thumb);
  }

  async remove(ids: readonly string[]): Promise<void> {
    this.urls.drop(ids);
    const database = this.#database;
    if (database !== null) {
      const objects = database.transaction(storeName, "readwrite").objectStore(storeName);
      await Promise.all(ids.map((id) => done(objects.delete(id))));
    }
  }
}
