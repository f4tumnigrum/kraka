import * as v from "valibot";
import { canonicalJson, NativeSessionIdSchema, type CapabilitySupport } from "@kraka/protocol";
import type {
  AdapterCallResult,
  NativeDiscoveredMessage,
  NativeDiscoveredSession,
  NativeDiscoveryPage,
  NativeDiscoveryRequest,
} from "@kraka/environment";
import type { AcpConnection, AcpLaunchSpec, AcpTransport } from "./acp";
import { initialized, validated } from "./native";
import { AcpDuplex, type Reply } from "./rpc";

type Negotiated = v.InferOutput<typeof initialized>["agentCapabilities"];
const listed = v.object({
  sessions: v.array(v.unknown()),
  nextCursor: v.optional(v.nullable(v.string())),
});
const info = v.object({
  sessionId: NativeSessionIdSchema,
  cwd: v.string(),
  title: v.optional(v.nullable(v.string())),
  updatedAt: v.optional(v.nullable(v.string())),
});
const replayed = v.object({
  sessionId: v.string(),
  update: v.object({
    sessionUpdate: v.string(),
    content: v.optional(v.unknown()),
    messageId: v.optional(v.string()),
  }),
});
const textContent = v.object({ type: v.literal("text"), text: v.string() });

/** List, load and resume are separate promises of a peer. History needs both list and load. */
export function acpHistorySupport(caps: Negotiated): CapabilitySupport {
  const list = !!caps.sessionCapabilities?.list,
    load = caps.loadSession,
    resume = !!caps.sessionCapabilities?.resume;
  if (list && load) return { kind: "native" };
  return {
    kind: "unsupported",
    reason: list
      ? "The peer lists sessions but cannot replay one through session/load."
      : load
        ? "The peer loads a known session but cannot list sessions."
        : resume
          ? "The peer resumes sessions but advertises neither session/list nor session/load, so its history cannot be listed or read."
          : "The peer advertises no session/list, session/load or session/resume.",
  };
}
function result(reply: Reply) {
  if ("code" in reply) throw Error("ACP history request rejected");
  return reply.result;
}
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? "");

/** Opens a connection of its own, reads, and closes it. It never sends session/new or session/prompt. */
export async function discoverAcpHistory(
  transport: AcpTransport<AcpConnection>,
  launch: AcpLaunchSpec,
  request: NativeDiscoveryRequest,
): Promise<AdapterCallResult<NativeDiscoveryPage>> {
  const rejected = (reason: "unsupported" | "invalidState" | "notFound", message: string) =>
    ({ kind: "rejected", reason, message }) as const;
  if (request.canonicalDirectory !== launch.workingDirectory)
    return rejected("invalidState", "The ACP peer was probed in another directory");
  const opened = await transport.open(launch);
  if (opened.kind === "rejected") return opened;
  const rpc = new AcpDuplex(transport, opened.value);
  try {
    const hello = rpc.request("initialize", { protocolVersion: 1, clientCapabilities: {} });
    await hello.written;
    const peer = validated(initialized, result(await hello.reply));
    const support = acpHistorySupport(peer.agentCapabilities);
    if (support.kind === "unsupported") return rejected("unsupported", support.reason);
    // The registered entry point is the only account identity a generic peer exposes.
    const account = new Bun.CryptoHasher("sha256")
      .update(canonicalJson([launch.command, ...launch.args, peer.agentInfo?.name ?? null]))
      .digest("hex");
    const summary = (raw: unknown): NativeDiscoveredSession | null => {
      const parsed = v.safeParse(info, raw);
      if (!parsed.success) return null;
      const at = parsed.output.updatedAt ? Date.parse(parsed.output.updatedAt) : Number.NaN;
      return {
        nativeSessionId: parsed.output.sessionId,
        directory: parsed.output.cwd,
        historySource: launch.command,
        title: parsed.output.title ?? null,
        createdAt: null,
        updatedAt: Number.isSafeInteger(at) ? at : null,
      };
    };
    const list = async (cursor: string | null) => {
      const call = rpc.request("session/list", {
        cwd: launch.workingDirectory,
        ...(cursor === null ? {} : { cursor }),
      });
      await call.written;
      const raw = result(await call.reply);
      return { raw, page: validated(listed, raw) };
    };
    if (request.session === null) {
      const { raw, page } = await list(request.cursor);
      const sessions: NativeDiscoveredSession[] = [];
      let skipped = 0;
      for (const row of page.sessions) {
        const session = summary(row);
        if (session) sessions.push(session);
        else skipped++;
      }
      return {
        kind: "ok",
        value: {
          kind: "sessions",
          account,
          sessions,
          skipped,
          scannedBytes: bytes(raw),
          next: page.nextCursor ?? null,
        },
      };
    }
    // The peer's own listing decides whether this session belongs to the directory.
    let session: NativeDiscoveredSession | null = null,
      cursor: string | null = null,
      scannedBytes = 0;
    const seen = new Set<string>();
    while (!session) {
      const { raw, page } = await list(cursor);
      scannedBytes += bytes(raw);
      session =
        page.sessions
          .map(summary)
          .find(
            (s) =>
              s?.nativeSessionId === request.session && s.directory === launch.workingDirectory,
          ) ?? null;
      cursor = page.nextCursor ?? null;
      if (cursor === null || seen.has(cursor)) break;
      seen.add(cursor);
    }
    if (!session) return rejected("notFound", "The ACP peer does not list this session here");
    const messages: NativeDiscoveredMessage[] = [];
    let skipped = 0,
      open: { key: string; message: NativeDiscoveredMessage } | null = null;
    const call = rpc.request("session/load", {
      sessionId: request.session,
      cwd: launch.workingDirectory,
      mcpServers: [],
    });
    rpc.onNotice = (method, params) => {
      if (method !== "session/update") return;
      rpc.refreshDeadline(call.id);
      const parsed = v.safeParse(replayed, params);
      if (!parsed.success || parsed.output.sessionId !== request.session) {
        skipped++;
        return;
      }
      const update = parsed.output.update;
      const role =
        update.sessionUpdate === "user_message_chunk"
          ? ("user" as const)
          : update.sessionUpdate === "agent_message_chunk"
            ? ("assistant" as const)
            : null;
      if (!role) {
        // Thoughts, tool calls and plans end the current visible message without becoming one.
        open = null;
        return;
      }
      const content = v.safeParse(textContent, update.content);
      if (!content.success) {
        skipped++;
        return;
      }
      scannedBytes += Buffer.byteLength(content.output.text);
      const key = `${role}:${update.messageId ?? ""}`;
      if (open && open.key === key) {
        open.message.text += content.output.text;
        return;
      }
      const message: NativeDiscoveredMessage = {
        id: update.messageId ?? `replayed-${messages.length + 1}`,
        role,
        text: content.output.text,
        at: null,
      };
      messages.push(message);
      open = { key, message };
    };
    await call.written;
    result(await call.reply);
    if (rpc.failure) throw rpc.failure;
    return {
      kind: "ok",
      value: { kind: "messages", account, session, messages, skipped, scannedBytes, next: null },
    };
  } catch {
    return rejected("invalidState", "ACP history could not be read");
  } finally {
    await rpc.close();
  }
}
