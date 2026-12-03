import type { ThreadCache } from "@kraka/client-runtime";
import {
  type CheckpointCapture,
  type DiffRequest,
  type ForgeProgress,
  ObjectKeySchema,
  type Thread,
  type WorktreeView,
  keyString,
} from "@kraka/protocol";
import * as v from "valibot";

type RoundDiff = Extract<DiffRequest, { kind: "round" }>;

function savedRow(cache: ThreadCache, objectType: string, id: string) {
  const key = v.safeParse(ObjectKeySchema, { objectType, id });
  return key.success ? (cache.rows[keyString(key.output)]?.row ?? null) : null;
}

export function threadRowOf(cache: ThreadCache, threadId: string): Thread | null {
  const row = savedRow(cache, "thread", threadId);
  return row?.objectType === "thread" ? row.value : null;
}

function captureOf(cache: ThreadCache, captureId: string): CheckpointCapture | null {
  const row = savedRow(cache, "checkpointCapture", captureId);
  return row?.objectType === "checkpointCapture" ? row.value : null;
}

export function roundDiffOf(cache: ThreadCache, thread: Thread, roundId: string): RoundDiff | null {
  const row = savedRow(cache, "round", roundId);
  if (row?.objectType !== "round" || row.value.threadId !== thread.id) {
    return null;
  }
  const { phase } = row.value.attempt;
  if (phase.kind !== "finished" && phase.kind !== "closing") {
    return null;
  }
  const result = captureOf(cache, phase.captureId)?.result;
  if (result?.kind !== "ready") {
    return null;
  }
  return "worktreeId" in result
    ? {
        threadId: thread.id,
        worktreeId: result.worktreeId,
        kind: "round",
        captureId: phase.captureId,
      }
    : {
        threadId: thread.id,
        directoryId: result.directoryId,
        generation: result.generation,
        kind: "round",
        captureId: phase.captureId,
      };
}

export function publicationsOf(cache: ThreadCache, threadId: string): readonly ForgeProgress[] {
  return Object.values(cache.scopes).flatMap((scope) =>
    Object.values(scope.publications ?? {}).filter(
      (progress) => progress.request.threadId === threadId,
    ),
  );
}

function worktreeOf(cache: ThreadCache, threadId: string): WorktreeView | null {
  for (const scope of Object.values(cache.scopes)) {
    for (const view of Object.values(scope.worktrees ?? {})) {
      if (view.status.threadId === threadId) {
        return view;
      }
    }
  }
  return null;
}

export function preparingOf(cache: ThreadCache, threadId: string): boolean {
  const phase = worktreeOf(cache, threadId)?.status.phase.kind;
  return phase === "building" || phase === "preparing";
}

export function baseOf(cache: ThreadCache, threadId: string): string | null {
  const phase = worktreeOf(cache, threadId)?.status.phase;
  if (phase === undefined || phase.kind === "absent") {
    return null;
  }
  const origin = phase.kind === "removing" ? phase.saved.origin : phase.origin;
  if (origin.kind === "empty") {
    return null;
  }
  if (origin.ref.startsWith("refs/heads/")) {
    return origin.ref.slice("refs/heads/".length);
  }
  const remote = origin.ref.startsWith("refs/remotes/")
    ? origin.ref.slice("refs/remotes/".length)
    : origin.ref;
  if (origin.kind !== "remoteTracking") {
    return remote;
  }
  const cut = remote.indexOf("/");
  return cut < 0 ? remote : remote.slice(cut + 1);
}
