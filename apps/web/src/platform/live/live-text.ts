import type { RoundLiveFrame } from "@kraka/protocol";
import { Store } from "../../lib/store";
import type { LiveText, Readable } from "../contract";
import type { EnvironmentLink } from "./link";

export interface LiveEntry {
  readonly key: string;
  readonly roundId: string;
  readonly attemptId: string;
  readonly itemId: string;
  readonly role: RoundLiveFrame["role"];
  readonly since: number;
  readonly final: boolean;
}

export interface LiveTextStore extends LiveText {
  readonly entries: Readable<readonly LiveEntry[]>;
  readonly text: (key: string) => string;
  readonly name: (aliases: ReadonlyMap<string, string>) => void;
  readonly retain: (keep: (entry: LiveEntry) => boolean) => void;
  readonly close: () => void;
}

export function liveKey(attemptId: string, role: RoundLiveFrame["role"], itemId: string): string {
  return JSON.stringify([attemptId, role, itemId]);
}

export function liveMessageId(entry: Pick<LiveEntry, "attemptId" | "itemId">): string {
  return `live:${entry.attemptId}:${entry.itemId}`;
}

export function liveText(
  link: EnvironmentLink,
  threadId: string,
  now: () => number = Date.now,
): LiveTextStore {
  const texts = new Map<string, string>();
  const meta = new Map<string, LiveEntry>();
  const listeners = new Map<string, Set<() => void>>();
  let names = new Map<string, string>();
  let keys = new Map<string, string>();
  const entries = new Store<readonly LiveEntry[]>([]);

  const nameOf = (key: string): string | undefined => names.get(key);
  const tell = (id: string | undefined): void => {
    if (id === undefined) {
      return;
    }
    for (const listener of [...(listeners.get(id) ?? [])]) {
      listener();
    }
  };
  const publish = (): void => {
    entries.set([...meta.values()]);
  };

  const heard = (frame: RoundLiveFrame): void => {
    if (frame.threadId !== threadId) {
      return;
    }
    const key = liveKey(frame.attemptId, frame.role, frame.itemId);
    const prior = texts.get(key) ?? "";
    if (!frame.final && frame.offset > prior.length) {
      return;
    }
    const next =
      frame.final || frame.offset === 0 ? frame.text : prior.slice(0, frame.offset) + frame.text;
    texts.set(key, next);
    const known = meta.get(key);
    if (known === undefined || known.final !== frame.final) {
      meta.set(key, {
        key,
        roundId: frame.roundId,
        attemptId: frame.attemptId,
        itemId: frame.itemId,
        role: frame.role,
        since: known?.since ?? now(),
        final: frame.final,
      });
      publish();
    }
    if (next !== prior) {
      tell(nameOf(key));
    }
  };
  const stop = link.live(heard);

  return {
    entries,
    get: (id) => {
      const key = keys.get(id);
      return key === undefined ? "" : (texts.get(key) ?? "");
    },
    subscribe: (id, listener) => {
      const set = listeners.get(id) ?? new Set();
      listeners.set(id, set);
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0 && listeners.get(id) === set) {
          listeners.delete(id);
        }
      };
    },
    text: (key) => texts.get(key) ?? "",
    name: (aliases) => {
      const before = names;
      names = new Map(aliases);
      keys = new Map([...names].map(([key, id]) => [id, key]));
      for (const [key, id] of names) {
        if (before.get(key) !== id) {
          tell(id);
        }
      }
      for (const [key, id] of before) {
        if (names.get(key) !== id) {
          tell(id);
        }
      }
    },
    retain: (keep) => {
      let dropped = false;
      for (const entry of [...meta.values()]) {
        if (!keep(entry)) {
          meta.delete(entry.key);
          texts.delete(entry.key);
          dropped = true;
        }
      }
      if (dropped) {
        publish();
      }
    },
    close: () => {
      stop();
      listeners.clear();
      meta.clear();
      texts.clear();
    },
  };
}
