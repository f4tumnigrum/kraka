import { Store } from "../../../lib/store";

const drafts = new Store<ReadonlyMap<string, string>>(new Map());

export function readDraft(key: string): string {
  return drafts.get().get(key) ?? "";
}

export function writeDraft(key: string, text: string): void {
  if (readDraft(key) === text) {
    return;
  }
  const next = new Map(drafts.get());
  if (text === "") {
    next.delete(key);
  } else {
    next.set(key, text);
  }
  drafts.set(next);
}
