import { readFile, rename } from "node:fs/promises";
import path from "node:path";
import { parseSettings, type Settings } from "../settings-protocol";
import { privateDir, sweep, writeAtomic } from "./files";

const version = 1;

export class SettingsFile {
  readonly #file: string;
  #value: Settings;

  private constructor(file: string, value: Settings) {
    this.#file = file;
    this.#value = value;
  }

  static async open(desk: string): Promise<SettingsFile> {
    const dir = path.join(desk, "meta");
    const file = path.join(dir, "settings.json");
    await privateDir(dir);
    await sweep(dir);
    let text: string | null;
    try {
      text = await readFile(file, "utf8");
    } catch {
      text = null;
    }
    if (text === null) {
      return new SettingsFile(file, parseSettings(null));
    }
    try {
      return new SettingsFile(file, parseSettings(JSON.parse(text)));
    } catch {
      await rename(file, `${file}.bad-${String(Date.now())}`).catch(() => undefined);
      return new SettingsFile(file, parseSettings(null));
    }
  }

  get value(): Settings {
    return this.#value;
  }

  async change(next: Settings): Promise<void> {
    await writeAtomic(this.#file, `${JSON.stringify({ v: version, ...next }, null, 2)}\n`);
    this.#value = next;
  }
}
