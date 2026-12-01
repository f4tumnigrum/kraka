import { readFileSync } from "node:fs";
import { writeFile, rename } from "node:fs/promises";
import { log } from "./log";

export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WindowRecord {
  readonly window_id: string;
  readonly route: string;
  readonly bounds: Bounds;
  readonly maximized: boolean;
  readonly display_id: number;
}

export interface Display {
  readonly id: number;
  readonly workArea: Bounds;
}

export const maxRouteBytes = 512;
export const writeInterval = 2000;

const version = 1;
const windowId = /^w_[0-9a-f]{16}$/;

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

export function routeOf(value: unknown): string | null {
  return typeof value === "string" &&
    value.startsWith("/") &&
    new TextEncoder().encode(value).length <= maxRouteBytes
    ? value
    : null;
}

function boundsOf(value: unknown): Bounds | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { x, y, width, height } = value as Readonly<Record<string, unknown>>;
  return integer(x) && integer(y) && integer(width) && integer(height) && width > 0 && height > 0
    ? { x, y, width, height }
    : null;
}

function recordOf(value: unknown): WindowRecord | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const raw = value as Readonly<Record<string, unknown>>;
  const id = raw["window_id"];
  const route = routeOf(raw["route"]);
  const bounds = boundsOf(raw["bounds"]);
  const display = raw["display_id"];
  if (
    typeof id !== "string" ||
    !windowId.test(id) ||
    route === null ||
    bounds === null ||
    !integer(display)
  ) {
    return null;
  }
  return {
    window_id: id,
    route,
    bounds,
    maximized: raw["maximized"] === true,
    display_id: display,
  };
}

export function parseWindows(text: string): WindowRecord[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  const listed: unknown[] =
    typeof value === "object" &&
    value !== null &&
    "windows" in value &&
    Array.isArray(value.windows)
      ? value.windows
      : [];
  const records: WindowRecord[] = [];
  for (const item of listed) {
    const record = recordOf(item);
    if (record !== null && !records.some((known) => known.window_id === record.window_id)) {
      records.push(record);
    }
  }
  return records;
}

export function serializeWindows(records: readonly WindowRecord[]): string {
  return `${JSON.stringify({ v: version, windows: records }, null, 2)}\n`;
}

function overlaps(first: Bounds, second: Bounds): boolean {
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
}

export function placed(
  record: WindowRecord,
  displays: readonly Display[],
  primary: Display,
): Bounds {
  const known = displays.some((display) => display.id === record.display_id);
  if (known && displays.some((display) => overlaps(record.bounds, display.workArea))) {
    return record.bounds;
  }
  const area = primary.workArea;
  const width = Math.min(record.bounds.width, area.width);
  const height = Math.min(record.bounds.height, area.height);
  return {
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    width,
    height,
  };
}

export class WindowsFile {
  readonly #file: string;
  #records: readonly WindowRecord[];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #written = 0;
  #writing: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
    try {
      this.#records = parseWindows(readFileSync(file, "utf8"));
    } catch {
      this.#records = [];
    }
  }

  get records(): readonly WindowRecord[] {
    return this.#records;
  }

  update(change: (records: readonly WindowRecord[]) => readonly WindowRecord[]): void {
    this.#records = change(this.#records);
    const wait = Math.max(0, this.#written + writeInterval - Date.now());
    this.#timer ??= setTimeout(() => {
      void this.flush();
    }, wait);
  }

  flush(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#written = Date.now();
    const text = serializeWindows(this.#records);
    const staged = `${this.#file}.tmp`;
    this.#writing = this.#writing
      .then(async () => {
        await writeFile(staged, text, { mode: 0o600 });
        await rename(staged, this.#file);
      })
      .catch((error: unknown) => {
        log("warn", `the windows were not saved: ${String(error)}`);
      });
    return this.#writing;
  }
}
