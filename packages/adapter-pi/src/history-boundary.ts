import type { NativeItemId } from "@kraka/protocol";
import type { PiTree } from "./native";

export type HistoryBoundary =
  | {
      kind: "fork";
      sessionFile: string;
      leafId: NativeItemId;
      entryId: NativeItemId;
      parentId: NativeItemId | null;
    }
  | { kind: "clone"; sessionFile: string; leafId: NativeItemId }
  | { kind: "unsupported"; reason: string };
type Entry = PiTree["entries"][number];
const isUser = (entry: Entry) => entry.type === "message" && entry.message?.role === "user";

export function activeBranch(tree: PiTree, leafId: NativeItemId | null): Entry[] | null {
  const byId = new Map(tree.entries.map((entry) => [entry.id, entry]));
  if (byId.size !== tree.entries.length) return null;
  const branch: Entry[] = [];
  const seen = new Set<NativeItemId>();
  for (let id = leafId; id !== null; ) {
    const entry = byId.get(id);
    if (!entry || seen.has(id)) return null;
    seen.add(id);
    branch.push(entry);
    id = entry.parentId;
  }
  return branch.reverse();
}

export function selectHistoryBoundary(input: {
  sessionFile: string | null;
  leafId: NativeItemId | null;
  targetEntryId: NativeItemId;
  inclusion: "before" | "through";
  nextEntryId?: NativeItemId | null;
  tree: PiTree;
}): HistoryBoundary {
  const { sessionFile, leafId, targetEntryId, inclusion, tree } = input;
  if (!sessionFile) return { kind: "unsupported", reason: "The Pi session has no file to fork" };
  if (leafId === null || tree.leafId !== leafId)
    return { kind: "unsupported", reason: "The active Pi leaf changed" };
  const branch = activeBranch(tree, leafId);
  if (!branch) return { kind: "unsupported", reason: "The Pi session tree is not a single chain" };
  const at = branch.findIndex((entry) => entry.id === targetEntryId);
  const target = branch[at];
  if (!target) return { kind: "unsupported", reason: "The entry is not on the active Pi branch" };
  if (!isUser(target)) return { kind: "unsupported", reason: "Pi forks only before a user entry" };
  if (inclusion === "before")
    return { kind: "fork", sessionFile, leafId, entryId: target.id, parentId: target.parentId };
  const end =
    input.nextEntryId === undefined
      ? branch.findIndex((entry, index) => index > at && isUser(entry))
      : input.nextEntryId === null
        ? -1
        : branch.findIndex((entry) => entry.id === input.nextEntryId);
  if (end < 0 && !input.nextEntryId) return { kind: "clone", sessionFile, leafId };
  const boundary = branch[end];
  if (!boundary || end <= at || !isUser(boundary))
    return { kind: "unsupported", reason: "The following round is not on the active Pi branch" };
  return { kind: "fork", sessionFile, leafId, entryId: boundary.id, parentId: boundary.parentId };
}
