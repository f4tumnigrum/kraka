import { getSessionInfo, getSessionMessages, listSessions } from "@anthropic-ai/claude-agent-sdk";
import * as v from "valibot";
import { runClaudeHistoryAction } from "./history-actions";

/** The SDK reads its account directory from the process environment, so each read runs in a process of its own. */
export const claudeHistoryCommand = "--internal-claude-history";
export const claudeHistoryRequest = v.strictObject({
  directory: v.string(),
  session: v.nullable(v.string()),
  offset: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  limit: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(200)),
});
const info = v.object({
  sessionId: v.string(),
  summary: v.optional(v.string()),
  customTitle: v.optional(v.string()),
  lastModified: v.optional(v.number()),
  fileSize: v.optional(v.number()),
  cwd: v.optional(v.string()),
  createdAt: v.optional(v.number()),
});
export const claudeHistoryReply = v.variant("kind", [
  v.strictObject({ kind: v.literal("sessions"), rows: v.array(info), more: v.boolean() }),
  v.strictObject({
    kind: v.literal("messages"),
    session: v.nullable(info),
    rows: v.array(v.unknown()),
    more: v.boolean(),
  }),
]);
export async function runClaudeHistoryWorker(argument: string | undefined) {
  const raw: unknown = JSON.parse(argument ?? "null");
  if (raw && typeof raw === "object" && "action" in raw) return runClaudeHistoryAction(raw);
  const request = v.parse(claudeHistoryRequest, raw);
  const { directory: dir, offset, limit } = request;
  let reply: v.InferInput<typeof claudeHistoryReply>;
  if (request.session === null) {
    // One extra row tells whether another page exists without a second pass.
    const rows = await listSessions({ dir, offset, limit: limit + 1, includeWorktrees: false });
    reply = { kind: "sessions", rows: rows.slice(0, limit), more: rows.length > limit };
  } else {
    const session = (await getSessionInfo(request.session, { dir })) ?? null;
    const rows = session
      ? await getSessionMessages(request.session, { dir, offset, limit: limit + 1 })
      : [];
    reply = { kind: "messages", session, rows: rows.slice(0, limit), more: rows.length > limit };
  }
  await new Promise<void>((resolve, reject) =>
    process.stdout.write(JSON.stringify(reply), (error) => (error ? reject(error) : resolve())),
  );
}
