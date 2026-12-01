import * as v from "valibot";
import {
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  type NativeRootTurnId,
} from "@kraka/protocol";
import type { CodexSessionHandle } from "./session-handle";
import { NativeError } from "./native";
import { forkBoundary, revertBoundary, type NativeTurnRow } from "./translate";

const rows = v.array(v.object({ id: NativeRootTurnIdSchema, status: v.string() }));
const threadSchema = v.object({
  id: v.string(),
  ephemeral: v.optional(v.nullable(v.boolean())),
  forkedFromId: v.optional(v.nullable(v.string())),
  turns: v.optional(rows),
});
const pageSchema = v.object({ data: rows, nextCursor: v.nullable(v.string()) });

async function loaded(handle: CodexSessionHandle) {
  const { thread } = v.parse(
    v.object({ thread: threadSchema }),
    await handle.rpc.request("thread/read", {
      threadId: handle.nativeSessionId,
      includeTurns: true,
    }),
  );
  if (thread.id !== handle.nativeSessionId || !thread.turns)
    throw new NativeError("invalidState", "Unverified Codex history");
  return { turns: thread.turns, ephemeral: thread.ephemeral === true };
}
/** Follow the server's cursors to the empty tail. A repeated cursor leaves the boundary unproven. */
async function paged(handle: CodexSessionHandle) {
  const turns: NativeTurnRow[] = [],
    seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page: v.InferOutput<typeof pageSchema> = v.parse(
      pageSchema,
      await handle.rpc.request("thread/turns/list", {
        threadId: handle.nativeSessionId,
        cursor,
        limit: 100,
      }),
    );
    turns.push(...page.data);
    cursor = page.nextCursor;
    if (cursor !== null) {
      if (seen.has(cursor)) throw new NativeError("invalidState", "Repeated Codex history cursor");
      seen.add(cursor);
    }
  } while (cursor !== null);
  return turns;
}
export async function forkCodex(
  handle: CodexSessionHandle,
  target: NativeRootTurnId,
  canPage: boolean,
) {
  const source = handle.nativeSessionId;
  const local = await loaded(handle);
  let boundary = forkBoundary(local.turns, target, !canPage);
  if (boundary.kind === "absent") boundary = forkBoundary(await paged(handle), target, true);
  if (boundary.kind !== "fork")
    throw new NativeError(
      "invalidState",
      boundary.kind === "refused" && boundary.reason === "ambiguous"
        ? "Ambiguous Codex fork boundary"
        : "Codex fork boundary is not an ended turn of this thread",
    );
  const reply = v.parse(
    v.object({ thread: threadSchema }),
    await handle.rpc.request("thread/fork", { threadId: source, lastTurnId: boundary.lastTurnId }),
  );
  const child = v.parse(NativeSessionIdSchema, reply.thread.id);
  const kept = reply.thread.turns;
  if (
    child === source ||
    (reply.thread.forkedFromId != null && reply.thread.forkedFromId !== source) ||
    (kept && (kept.length !== boundary.kept || kept.at(-1)?.id !== target))
  )
    throw new NativeError("unsafeToRetry", "Codex returned an unverified fork");
  return child;
}
/** Truncate with `thread/revert`, then read the remaining turns back from the reply. */
export async function revertCodex(
  handle: CodexSessionHandle,
  expected: readonly NativeRootTurnId[],
  keep: number,
  recovery: boolean,
  mayWrite: () => boolean,
  canPage: boolean,
): Promise<{
  outcome: "succeeded" | "failed" | "unknown";
  boundary: NativeRootTurnId | null;
  wrote: boolean;
}> {
  const first = expected[keep] ?? null;
  const local = await loaded(handle);
  let boundary = revertBoundary(local.turns, expected, keep, !canPage);
  if (boundary.kind === "absent")
    boundary = revertBoundary(await paged(handle), expected, keep, true);
  if (boundary.kind === "done") return { outcome: "succeeded", boundary: first, wrote: false };
  if (recovery) return { outcome: "unknown", boundary: first, wrote: false };
  if (boundary.kind !== "revert" || local.ephemeral || !mayWrite())
    return { outcome: "failed", boundary: first, wrote: false };
  const reply = v.parse(
    v.object({ thread: threadSchema }),
    await handle.rpc.request("thread/revert", {
      threadId: handle.nativeSessionId,
      beforeTurnId: boundary.beforeTurnId,
    }),
  );
  const after = reply.thread.turns?.map((t) => t.id);
  return {
    outcome:
      reply.thread.id === handle.nativeSessionId &&
      after !== undefined &&
      Bun.deepEquals(after, boundary.remaining)
        ? "succeeded"
        : "unknown",
    boundary: boundary.beforeTurnId,
    wrote: true,
  };
}
