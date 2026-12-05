import { brand, isRecord } from "@kraka/interface-core";
import type { CreationNote, CreationNotes } from "./project-adding";

const prefix = `${brand.id}:creations:`;

function noteOf(value: unknown): CreationNote | null {
  if (!isRecord(value)) return null;
  const { kind, name, source, destination } = value;
  if (kind !== "clone" && kind !== "create") return null;
  if (typeof name !== "string" || typeof destination !== "string") return null;
  if (source !== null && typeof source !== "string") return null;
  return { kind, name, source, destination };
}

export const storedCreationNotes: CreationNotes = {
  read: (environment) => {
    try {
      const raw: unknown = JSON.parse(
        globalThis.localStorage?.getItem(prefix + environment) ?? "{}",
      );
      if (!isRecord(raw)) return {};
      const notes: Record<string, CreationNote> = {};
      for (const [id, value] of Object.entries(raw)) {
        const note = noteOf(value);
        if (note !== null) notes[id] = note;
      }
      return notes;
    } catch {
      return {};
    }
  },
  write: (environment, notes) => {
    try {
      globalThis.localStorage?.setItem(prefix + environment, JSON.stringify(notes));
    } catch {
      return;
    }
  },
};
