import * as v from "valibot";
import { NativeSessionIdSchema } from "@kraka/protocol";
import type {
  AdapterCallResult,
  NativeDiscoveredMessage,
  NativeDiscoveredSession,
  NativeDiscoveryPage,
  NativeDiscoveryRequest,
} from "@kraka/environment";
import { unixSeconds } from "./native-numbers";
import { accountFingerprint, type CodexProbe } from "./discovery";
import { NativeError, object } from "./native";
import { CodexConnection, type Launch } from "./stdio";

const page = v.object({
  data: v.array(v.unknown()),
  nextCursor: v.optional(v.nullable(v.string())),
});
const thread = v.object({
  id: NativeSessionIdSchema,
  cwd: v.string(),
  path: v.optional(v.nullable(v.string())),
  preview: v.optional(v.nullable(v.string())),
  name: v.optional(v.nullable(v.string())),
  createdAt: v.optional(v.unknown()),
  updatedAt: v.optional(v.unknown()),
});
const item = v.variant("type", [
  v.object({
    type: v.literal("userMessage"),
    id: v.pipe(v.string(), v.minLength(1)),
    content: v.array(v.unknown()),
  }),
  v.object({
    type: v.literal("agentMessage"),
    id: v.pipe(v.string(), v.minLength(1)),
    text: v.string(),
  }),
]);
const turn = v.object({
  id: v.string(),
  items: v.array(v.unknown()),
  startedAt: v.optional(v.unknown()),
  completedAt: v.optional(v.unknown()),
});
const textPart = v.object({ type: v.literal("text"), text: v.string() });

function summary(raw: unknown, home: string | null): NativeDiscoveredSession | null {
  const parsed = v.safeParse(thread, raw);
  if (!parsed.success) return null;
  const t = parsed.output;
  return {
    nativeSessionId: t.id,
    directory: t.cwd,
    // A persisted thread names its rollout file. Without one the account's history root is the source.
    historySource: t.path ?? home ?? "codex",
    title: t.name || t.preview || null,
    createdAt: unixSeconds(t.createdAt),
    updatedAt: unixSeconds(t.updatedAt),
  };
}
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? "");

/** Reads thread metadata and turns from the selected account. It never starts a thread or a turn. */
export async function discoverCodexHistory(
  launch: Launch,
  probe: CodexProbe,
  request: NativeDiscoveryRequest,
  now: () => number = Date.now,
): Promise<AdapterCallResult<NativeDiscoveryPage>> {
  const rejected = (
    reason: "unsupported" | "invalidState" | "notAuthenticated" | "notFound",
    message: string | null,
  ) => ({ kind: "rejected", reason, message }) as const;
  if (request.canonicalDirectory !== launch.cwd)
    return rejected("invalidState", "Codex was probed in another directory");
  let rpc: CodexConnection | undefined;
  try {
    rpc = new CodexConnection(launch, now);
    if ((await rpc.initialize()) !== probe.nativeHome)
      return rejected("invalidState", "Codex history location changed");
    const account = object(await rpc.request("account/read", { refreshToken: false }));
    const fingerprint = accountFingerprint(account);
    if (!probe.accountContext || fingerprint !== probe.accountContext)
      return rejected("notAuthenticated", "Codex account changed");
    if (request.session === null) {
      const raw = await rpc.request("thread/list", {
        cursor: request.cursor,
        limit: 50,
        cwd: launch.cwd,
      });
      const listed = v.parse(page, raw);
      const sessions: NativeDiscoveredSession[] = [];
      let skipped = 0;
      for (const row of listed.data) {
        const session = summary(row, probe.nativeHome);
        if (session) sessions.push(session);
        else skipped++;
      }
      return {
        kind: "ok",
        value: {
          kind: "sessions",
          account: fingerprint,
          sessions,
          skipped,
          scannedBytes: bytes(raw),
          next: listed.nextCursor ?? null,
        },
      };
    }
    const read = object(
      await rpc.request("thread/read", { threadId: request.session, includeTurns: false }),
    );
    const session = summary(read.thread, probe.nativeHome);
    if (!session || session.nativeSessionId !== request.session)
      return rejected("notFound", "Codex returned another thread");
    const raw = await rpc.request("thread/turns/list", {
      threadId: request.session,
      cursor: request.cursor,
      limit: 50,
    });
    const listed = v.parse(page, raw);
    const messages: NativeDiscoveredMessage[] = [];
    let skipped = 0;
    for (const row of listed.data) {
      const parsed = v.safeParse(turn, row);
      if (!parsed.success) {
        skipped++;
        continue;
      }
      for (const entry of parsed.output.items) {
        const decoded = v.safeParse(item, entry);
        // Tool calls, reasoning and approvals are not visible conversation text.
        if (!decoded.success) continue;
        const value = decoded.output;
        if (value.type === "agentMessage") {
          messages.push({
            id: value.id,
            role: "assistant",
            text: value.text,
            at: unixSeconds(parsed.output.completedAt),
          });
          continue;
        }
        const text = value.content
          .flatMap((part) => {
            const p = v.safeParse(textPart, part);
            return p.success ? [p.output.text] : [];
          })
          .join("");
        messages.push({
          id: value.id,
          role: "user",
          text,
          at: unixSeconds(parsed.output.startedAt),
        });
      }
    }
    return {
      kind: "ok",
      value: {
        kind: "messages",
        account: fingerprint,
        session,
        messages,
        skipped,
        scannedBytes: bytes(raw) + bytes(read),
        next: listed.nextCursor ?? null,
      },
    };
  } catch (error) {
    if (error instanceof NativeError)
      return rejected(
        error.code === -32601
          ? "unsupported"
          : error.reason === "notAuthenticated"
            ? "notAuthenticated"
            : "invalidState",
        error.code === -32601 ? "This Codex version does not page thread history" : error.message,
      );
    return rejected("invalidState", "Codex history could not be read");
  } finally {
    await rpc?.close();
  }
}
