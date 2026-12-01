import { Store } from "../lib/store";
import {
  parseBehavior,
  parseKeymap,
  parseLanguageChoice,
  parseLayout,
  parsePreferences,
  scoped,
} from "@kraka/interface-core";

interface Setting<T> {
  readonly key: string;
  readonly read: () => T;
  readonly write: (value: T) => void;
}

function setting<T>(name: string, parse: (raw: unknown) => T, plainText = false): Setting<T> {
  const key = scoped(name);
  return {
    key,
    read: () => {
      try {
        const raw = window.localStorage.getItem(key);
        return parse(raw === null || plainText ? raw : JSON.parse(raw));
      } catch {
        return parse(null);
      }
    },
    write: (value) => {
      window.localStorage.setItem(key, plainText ? String(value) : JSON.stringify(value));
    },
  };
}

function persisted<T>(entry: Setting<T>) {
  const state = new Store(entry.read());
  const change = (reduce: (current: T) => T): Promise<void> => {
    const save = (): void => {
      const next = reduce(entry.read());
      entry.write(next);
      state.set(next);
    };
    return "locks" in navigator
      ? navigator.locks.request(entry.key, save)
      : Promise.resolve().then(save);
  };
  return {
    state,
    change,
    set: (value: T) => change(() => value),
    refresh: (key: string | null) => {
      if (key === entry.key || key === null) state.set(entry.read());
    },
  };
}

export function browserSettings() {
  const appearance = persisted(setting("appearance", parsePreferences));
  const keys = persisted(setting("keys", parseKeymap));
  const behavior = persisted(setting("behavior", parseBehavior));
  const language = persisted(setting("language", parseLanguageChoice, true));
  const layout = setting("layout", parseLayout);
  window.addEventListener("storage", (event) => {
    if (event.storageArea !== window.localStorage) return;
    for (const entry of [appearance, keys, behavior, language]) entry.refresh(event.key);
  });
  return { appearance, keys, behavior, language, layout };
}
