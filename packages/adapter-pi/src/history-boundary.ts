import type { NativeItemId } from "@kraka/protocol";
import type { PiTree } from "./native";

export type HistoryBoundary =
  | {
      /** Pi forks before this user entry. Everything from it to the leaf stays on the source branch. */
      kind: "fork";
      sessionFile: string;
      leafId: NativeItemId;
      entryId: NativeItemId;
      /** The last entry the new branch keeps. Null when the fork starts an empty conversation. */
      parentId: NativeItemId | null;
    }
  | { kind: "clone"; sessionFile: string; leafId: NativeItemId }
  | { kind: "unsupported"; reason: string };
type Entry = PiTree["entries"][number];
const isUser = (entry: Entry) => entry.type === "message" && entry.message?.role === "user";

/** Entries append in write order and can interleave abandoned branches. Only the parent chain of the leaf is the conversation. */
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

/**
 * Chooses the one native request that represents a host boundary on the selected leaf.
 * `before` drops the target entry and everything after it. `through` keeps the target's whole
 * turn: Pi can only fork before a user entry, so the next user entry on the branch is the
 * exclusive boundary, and a target whose turn ends at the leaf is cloned.
 */
export function selectHistoryBoundary(input: {
  sessionFile: string | null;
  leafId: NativeItemId | null;
  targetEntryId: NativeItemId;
  inclusion: "before" | "through";
  /** With `through`: the first user entry of the following host round. Null says there is none. */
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
  if (!target)
    return { kind: "unsupported", reason: "The entry is not on the active Pi branch" };
  if (!isUser(target))
    return { kind: "unsupported", reason: "Pi forks only before a user entry" };
  if (inclusion === "before")
    return { kind: "fork", sessionFile, leafId, entryId: target.id, parentId: target.parentId };
  // A host that recorded the following round names its first entry. A steer inside the kept
  // turn is also a user entry, so the tree alone can only offer the next one it finds.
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
