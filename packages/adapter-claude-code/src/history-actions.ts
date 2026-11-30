import { forkSession, getSessionMessages } from "@anthropic-ai/claude-agent-sdk";
import * as v from "valibot";

const id = v.pipe(v.string(), v.minLength(1));
const target = { directory: v.string(), session: id };
/** Session-scoped history actions. Like every SDK history read, each runs in a process of its own. */
export const claudeHistoryAction = v.variant("action", [
  v.strictObject({ action: v.literal("fork"), ...target, root: id }),
  v.strictObject({
    action: v.literal("boundary"),
    ...target,
    roots: v.array(id),
    keep: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  }),
]);
export const claudeHistoryActionReply = v.variant("kind", [
  v.strictObject({
    kind: v.literal("fork"),
    /** Null when the source round or its closing entry is not on the session's chain. */
    sessionId: v.nullable(v.string()),
    verified: v.boolean(),
  }),
  v.strictObject({
    kind: v.literal("boundary"),
    /** The last kept entry, read from the chain while the first dropped round is still on it. */
    boundary: v.nullable(v.string()),
    kept: v.boolean(),
    remaining: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  }),
]);
const prompt = v.object({
  type: v.literal("user"),
  message: v.object({ content: v.union([v.string(), v.array(v.object({ type: v.string() }))]) }),
});
/** A new round begins at a user entry that carries a prompt, not a tool result. */
function opensRound(entry: unknown) {
  const parsed = v.safeParse(prompt, entry);
  if (!parsed.success) return false;
  const content = parsed.output.message.content;
  return typeof content === "string" || content.some((part) => part.type !== "tool_result");
}
export async function runClaudeHistoryAction(raw: unknown) {
  const request = v.parse(claudeHistoryAction, raw),
    { directory: dir, session } = request;
  const chain = await getSessionMessages(session, { dir });
  let reply: v.InferInput<typeof claudeHistoryActionReply>;
  if (request.action === "fork") {
    const start = chain.findIndex((entry) => entry.uuid === request.root);
    // The round closes at the last entry before the next prompt.
    const following = chain.findIndex((entry, at) => at > start && opensRound(entry));
    const last = start < 0 ? undefined : chain[(following < 0 ? chain.length : following) - 1];
    if (!last || !opensRound(chain[start]))
      reply = { kind: "fork", sessionId: null, verified: false };
    else {
      const copied = following < 0 ? chain.length : following;
      const forked = await forkSession(session, { dir, upToMessageId: last.uuid });
      const branch = await getSessionMessages(forked.sessionId, { dir });
      reply = {
        kind: "fork",
        sessionId: forked.sessionId,
        verified: forked.sessionId !== session && branch.length === copied,
      };
    }
  } else {
    const kept = request.roots.slice(0, request.keep),
      dropped = request.roots.slice(request.keep);
    const on = new Set(chain.map((entry) => entry.uuid));
    const first = dropped[0] === undefined ? -1 : chain.findIndex((e) => e.uuid === dropped[0]);
    reply = {
      kind: "boundary",
      boundary: first > 0 ? (chain[first - 1]?.uuid ?? null) : null,
      kept: kept.every((root) => on.has(root)),
      remaining: dropped.filter((root) => on.has(root)).length,
    };
  }
  await new Promise<void>((resolve, reject) =>
    process.stdout.write(JSON.stringify(reply), (error) => (error ? reject(error) : resolve())),
  );
}
