import type { Readable } from "../platform/contract";

export class Clock implements Readable<number> {
  #now: number;
  #timer: ReturnType<typeof setInterval> | null = null;
  readonly #listeners = new Set<() => void>();
  readonly #read: () => number;
  readonly #interval: number;

  constructor(read: () => number = Date.now, interval = 30_000) {
    this.#read = read;
    this.#interval = interval;
    this.#now = read();
  }

  readonly get = (): number => this.#now;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (this.#timer === null) {
      this.#now = this.#read();
      this.#timer = setInterval(this.#tick, this.#interval);
    }
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0 && this.#timer !== null) {
        clearInterval(this.#timer);
        this.#timer = null;
      }
    };
  };

  readonly #tick = (): void => {
    this.#now = this.#read();
    for (const listener of [...this.#listeners]) {
      listener();
    }
  };
}

export const wallClock = new Clock();
