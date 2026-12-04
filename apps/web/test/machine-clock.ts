import type { Timers } from "../src/dev/sample-thread";

export function machineClock() {
  const waiting = new Map<number, { readonly at: number; readonly run: () => void }>();
  let time = 0;
  let serial = 0;
  const timers: Timers = {
    set: (run, ms) => {
      serial += 1;
      waiting.set(serial, { at: time + ms, run });
      return serial;
    },
    clear: (handle) => {
      waiting.delete(handle as number);
    },
  };
  const advance = (ms: number): void => {
    const until = time + ms;
    for (let turn = 0; turn < 100_000; turn += 1) {
      let next: number | null = null;
      for (const [id, entry] of waiting)
        if (entry.at <= until && (next === null || entry.at < (waiting.get(next)?.at ?? 0)))
          next = id;
      const entry = next === null ? undefined : waiting.get(next);
      if (next === null || entry === undefined) break;
      waiting.delete(next);
      time = entry.at;
      entry.run();
    }
    time = until;
  };
  return { timers, advance };
}
