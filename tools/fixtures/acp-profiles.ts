import * as v from "valibot";
import compactSample from "../../fixtures/executors/acp/compact.jsonl" with { type: "text" };
import { parseExecutorSample } from "../../packages/adapter-replay/src/recording";
import { Journal } from "./route-network";

/**
 * Two ACP v1 agents for one compiled peer. Profile A advertises list, load, image input and the
 * first-party manual compact extension. Profile B offers the baseline. The peer process only
 * copies lines, so every native reply is decided here and every native request is on the ledger.
 */
export type AcpProfile = "profile-a" | "profile-b";
type RpcId = string | number;
const entry = v.object({
  peer: v.string(),
  kind: v.string(),
  key: v.union([v.string(), v.number()]),
  wire: v.optional(v.unknown()),
  scenario: v.picklist(["profile-a", "profile-b"]),
  cwd: v.string(),
});
export type AcpProfileEntry = v.InferOutput<typeof entry>;
const rpc = v.object({
  id: v.optional(v.union([v.string(), v.number()])),
  method: v.optional(v.string()),
  params: v.optional(v.unknown()),
  result: v.optional(v.unknown()),
});
const sessionParams = v.object({
  cwd: v.string(),
  sessionId: v.optional(v.string()),
  cursor: v.optional(v.string()),
  mcpServers: v.optional(
    v.array(
      v.object({
        name: v.string(),
        command: v.string(),
        args: v.array(v.string()),
        env: v.array(v.object({ name: v.string(), value: v.string() })),
      }),
    ),
  ),
});
const promptParams = v.object({ sessionId: v.string(), prompt: v.array(v.unknown()) });
const textBlock = v.object({ type: v.literal("text"), text: v.string() });
const compactParams = v.object({
  sessionId: v.string(),
  compactionId: v.string(),
  instructions: v.nullable(v.string()),
});
const toolResult = v.object({ structuredContent: v.unknown(), isError: v.boolean() });
export const authenticationMarker = "private-fixture-marker-";
export const manualCompact = "_kraka.dev/session/compact";

type Message = { id: string; role: "user" | "assistant"; text: string };
type Session = {
  profile: AcpProfile;
  cwd: string;
  messages: Message[];
  /** Old tool and permission items that a load replays between the messages. */
  replayed: unknown[];
};
type Reply = { frames: unknown[]; spawn?: unknown; mcp?: unknown[]; done?: boolean };
type Peer = {
  id: string;
  profile: AcpProfile;
  outbox: unknown[];
  toolLines: unknown[];
  poll: (() => void) | null;
  closing: boolean;
  nextTool: number;
  tools: ReturnType<typeof Promise.withResolvers<string[]>>;
  calls: Map<number, (result: unknown) => void>;
};
const update = (sessionId: string, body: object) => ({
  jsonrpc: "2.0",
  method: "session/update",
  params: { sessionId, update: body },
});
const result = (id: RpcId, value: unknown) => ({ jsonrpc: "2.0", id, result: value });
const failure = (id: RpcId, code: number, message: string, data?: unknown) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message, ...(data === undefined ? {} : { data }) },
});
const chunk = (sessionId: string, message: Message) =>
  update(sessionId, {
    sessionUpdate: message.role === "user" ? "user_message_chunk" : "agent_message_chunk",
    content: { type: "text", text: message.text },
    messageId: message.id,
  });

export function acpProfiles() {
  const ledger = new Journal<AcpProfileEntry>();
  const sessions = new Map<string, Session>();
  const peers = new Map<string, Peer>();
  const held = new Set<string>();
  const prompts: { profile: AcpProfile; peer: string; sessionId: string; blocks: unknown[] }[] = [];
  let created = 0,
    draining = false;
  const sample = parseExecutorSample(compactSample);
  if (sample.header.sourceRevision !== "d3ac0e6") throw Error("Wrong ACP fixture revision");

  function peerOf(item: AcpProfileEntry) {
    let peer = peers.get(item.peer);
    if (!peer) {
      const tools = Promise.withResolvers<string[]>();
      void tools.promise.catch(() => {});
      peer = {
        id: item.peer,
        profile: item.scenario,
        outbox: [],
        toolLines: [],
        poll: null,
        closing: false,
        nextTool: 3,
        tools,
        calls: new Map(),
      };
      peers.set(item.peer, peer);
    }
    return peer;
  }
  function wake(peer: Peer) {
    peer.poll?.();
    peer.poll = null;
  }
  function push(peer: Peer, frames: readonly unknown[]) {
    peer.outbox.push(...frames);
    wake(peer);
  }
  function toolServer(peer: Peer, params: v.InferOutput<typeof sessionParams>): Partial<Reply> {
    const server = params.mcpServers?.[0];
    if (!server) return {};
    return {
      spawn: server,
      mcp: [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "fixture-acp", version: "1" },
          },
        },
      ],
    };
  }
  function finish(sessionId: string, text: string) {
    const session = sessions.get(sessionId);
    const message: Message = {
      id: `${sessionId}-a${session?.messages.length ?? 0}`,
      role: "assistant",
      text,
    };
    session?.messages.push(message);
    return chunk(sessionId, message);
  }
  /** One line the peer read from the adapter. The reply is what an agent of this profile writes back. */
  function native(peer: Peer, item: AcpProfileEntry): Reply {
    const request = v.parse(rpc, item.wire);
    const { id, method } = request;
    if (!method) return { frames: [] };
    const capable = peer.profile === "profile-a";
    if (method === "session/cancel") {
      const { sessionId } = v.parse(v.object({ sessionId: v.string() }), request.params);
      const stopped = ledger.items.find(
        (e) =>
          e.peer === peer.id &&
          e.kind === "session/prompt" &&
          held.delete(JSON.stringify([peer.id, e.key])) &&
          v.parse(v.object({ params: promptParams }), e.wire).params.sessionId === sessionId,
      );
      return { frames: stopped ? [result(stopped.key, { stopReason: "cancelled" })] : [] };
    }
    if (id === undefined) return { frames: [] };
    const absent = { frames: [failure(id, -32601, "Method not found")] };
    switch (method) {
      case "initialize":
        return {
          frames: [
            result(id, {
              protocolVersion: 1,
              agentCapabilities: capable
                ? {
                    loadSession: true,
                    promptCapabilities: { image: true },
                    sessionCapabilities: { list: {} },
                    _meta: { "kraka.dev": { manualCompact: {} } },
                  }
                : {},
              agentInfo: { name: `fixture-${peer.profile}`, version: "1.0.0" },
            }),
          ],
        };
      case "session/new": {
        const params = v.parse(sessionParams, request.params);
        const sessionId = `${peer.profile}-${++created}`;
        sessions.set(sessionId, {
          profile: peer.profile,
          cwd: params.cwd,
          messages: [],
          replayed: [],
        });
        if (holding.has(`${peer.profile}:${method}`)) {
          held.add(JSON.stringify([peer.id, id]));
          pendingSessions.set(JSON.stringify([peer.id, id]), sessionId);
          return { frames: [] };
        }
        return { frames: [result(id, { sessionId })], ...toolServer(peer, params) };
      }
      case "session/list": {
        if (!capable) return absent;
        const params = v.parse(sessionParams, request.params);
        const listed = [...sessions].filter(
          ([, s]) => s.profile === peer.profile && s.cwd === params.cwd && s.messages.length,
        );
        // One row per page, so every listing of two sessions needs its cursor.
        const at = params.cursor === undefined ? 0 : Number(params.cursor);
        const row = listed[at];
        return {
          frames: [
            result(id, {
              sessions: row
                ? [{ sessionId: row[0], cwd: row[1].cwd, title: row[1].messages[0]?.text ?? null }]
                : [],
              ...(at + 1 < listed.length ? { nextCursor: String(at + 1) } : {}),
            }),
          ],
        };
      }
      case "session/load": {
        if (!capable) return absent;
        const params = v.parse(sessionParams, request.params);
        const session = params.sessionId ? sessions.get(params.sessionId) : undefined;
        if (!session || session.profile !== peer.profile || !params.sessionId)
          return { frames: [failure(id, -32002, "Session not found")] };
        const sessionId = params.sessionId;
        return {
          frames: [
            ...session.messages.map((message) => chunk(sessionId, message)),
            ...session.replayed,
            result(id, {}),
          ],
          ...toolServer(peer, params),
        };
      }
      case "session/prompt": {
        const params = v.parse(promptParams, request.params);
        prompts.push({
          profile: peer.profile,
          peer: peer.id,
          sessionId: params.sessionId,
          blocks: params.prompt,
        });
        const texts = params.prompt.flatMap((block) => {
          const parsed = v.safeParse(textBlock, block);
          return parsed.success ? [parsed.output.text] : [];
        });
        const text = texts.at(-1) ?? "";
        const session = sessions.get(params.sessionId);
        session?.messages.push({
          id: `${params.sessionId}-u${session.messages.length}`,
          role: "user",
          text,
        });
        if (text.includes("sign-in required"))
          return {
            frames: [
              failure(id, -32000, authenticationMarker + peer.id, {
                marker: authenticationMarker + peer.id,
              }),
            ],
          };
        if (holding.has(`${peer.profile}:${method}`)) {
          held.add(JSON.stringify([peer.id, id]));
          return { frames: [] };
        }
        return {
          frames: [
            finish(params.sessionId, "Fixture answer."),
            result(id, { stopReason: "end_turn" }),
          ],
        };
      }
      case manualCompact: {
        if (!capable) return absent;
        const params = v.parse(compactParams, request.params);
        if (holding.has(`${peer.profile}:${method}`)) {
          held.add(JSON.stringify([peer.id, id]));
          return { frames: [] };
        }
        return {
          frames: [
            result(id, {
              compactionId: params.compactionId,
              status: "completed",
              summary: "Fixture summary.",
              firstKeptEntryId: null,
            }),
          ],
        };
      }
      default:
        return absent;
    }
  }
  /** One line the tool relay wrote to the agent side of its pipe. */
  function tool(peer: Peer, wire: unknown): Reply {
    const line = v.parse(rpc, wire);
    const list = { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} };
    if (line.method === "notifications/tools/list_changed") return { frames: [], mcp: [list] };
    if (line.id === 1)
      return {
        frames: [],
        mcp: [{ jsonrpc: "2.0", method: "notifications/initialized" }, list],
      };
    if (line.id === 2) {
      const listed = v.parse(
        v.object({ tools: v.array(v.object({ name: v.string() })) }),
        line.result,
      );
      // An empty listing precedes the grant of this attempt.
      if (listed.tools.length) peer.tools.resolve(listed.tools.map((t) => t.name));
      return { frames: [] };
    }
    if (typeof line.id === "number") {
      peer.calls.get(line.id)?.(line.result);
      peer.calls.delete(line.id);
    }
    return { frames: [] };
  }
  const holding = new Set<string>();
  const pendingSessions = new Map<string, string>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const item = v.parse(entry, await request.json());
      const peer = peerOf(item);
      if (item.kind === "poll") {
        if (!peer.outbox.length && !peer.toolLines.length && !peer.closing && !draining) {
          const woken = Promise.withResolvers<void>();
          peer.poll = woken.resolve;
          // An idle answer keeps the request shorter than any client timeout.
          const idle = setTimeout(woken.resolve, 15000);
          await woken.promise;
          clearTimeout(idle);
        }
        const reply: Reply = {
          frames: peer.outbox.splice(0),
          mcp: peer.toolLines.splice(0),
          done: peer.closing || draining,
        };
        return Response.json(reply);
      }
      ledger.push(item);
      if (item.kind === "closing") {
        peer.closing = true;
        wake(peer);
        return Response.json({ frames: [] });
      }
      if (item.kind === "eof") return Response.json({ frames: [] });
      return Response.json(item.kind === "mcp" ? tool(peer, item.wire) : native(peer, item));
    },
  });
  const requests = (profile: AcpProfile, method: string) =>
    ledger.items.filter((e) => e.scenario === profile && e.kind === method);
  function answer(item: AcpProfileEntry, frames: readonly unknown[]) {
    const peer = peers.get(item.peer);
    if (!peer || !held.delete(JSON.stringify([item.peer, item.key])))
      throw Error("No held native request");
    push(peer, frames);
  }
  return {
    ledger,
    url: server.url.href,
    prompts,
    requests,
    /** Native requests of one method that this profile's peers received, over every process. */
    count: (profile: AcpProfile, method: string) => requests(profile, method).length,
    /** From now on a request of this method gets no reply until the test supplies one. */
    hold(profile: AcpProfile, method: string) {
      holding.add(`${profile}:${method}`);
    },
    unhold(profile: AcpProfile, method: string) {
      holding.delete(`${profile}:${method}`);
    },
    /** The next request of this method, by its typed RPC ID. */
    arrived: (profile: AcpProfile, method: string, since = 0) =>
      ledger.until((e) => e.scenario === profile && e.kind === method, since, 30000),
    /** Ends a held prompt with visible text. */
    finishPrompt(item: AcpProfileEntry, text = "Fixture answer.") {
      const { sessionId } = v.parse(v.object({ params: promptParams }), item.wire).params;
      answer(item, [finish(sessionId, text), result(item.key, { stopReason: "end_turn" })]);
    },
    /** Answers a held session/new with the ID it was assigned, or with one the test chooses. */
    finishSession(item: AcpProfileEntry, sessionId?: string) {
      const assigned = pendingSessions.get(JSON.stringify([item.peer, item.key]));
      answer(item, [result(item.key, { sessionId: sessionId ?? assigned })]);
      return sessionId ?? assigned;
    },
    /** Supplies the terminal proof of a held manual compaction as its own reply. */
    finishCompact(item: AcpProfileEntry, summary: string) {
      const { compactionId } = v.parse(v.object({ params: compactParams }), item.wire).params;
      answer(item, [
        result(item.key, { compactionId, status: "completed", summary, firstKeptEntryId: null }),
      ]);
    },
    /** Drops the reply's proof: the peer reports an internal error after a possible write. */
    dropCompact(item: AcpProfileEntry) {
      answer(item, [failure(item.key, -32603, "Internal error")]);
    },
    /** The terminal proof as a notification, tagged by session, origin and compaction ID. */
    proveCompact(item: AcpProfileEntry, summary: string, times = 1) {
      const peer = peers.get(item.peer);
      const { sessionId, compactionId } = v.parse(
        v.object({ params: compactParams }),
        item.wire,
      ).params;
      if (!peer) throw Error("Unknown peer");
      const proof = update(sessionId, {
        sessionUpdate: "compaction_update",
        compactionId,
        status: "completed",
        summary,
        _meta: { "kraka.dev": { origin: "manual" } },
      });
      push(
        peer,
        Array.from({ length: times }, () => proof),
      );
    },
    /** The checked-in automatic compaction notices, addressed to a live session. */
    automaticCompaction(item: AcpProfileEntry, sessionId: string) {
      const peer = peers.get(item.peer);
      if (!peer) throw Error("Unknown peer");
      const frames = [6, 7].map((seq) => {
        const frame = v.parse(
          v.object({ method: v.string(), params: v.object({ update: v.unknown() }) }),
          sample.frames[seq - 1]?.frame,
        );
        return {
          jsonrpc: "2.0",
          method: frame.method,
          params: { sessionId, update: frame.params.update },
        };
      });
      push(peer, frames);
      return frames;
    },
    /** Adds a session to this profile's own store, as if an earlier process had written it. */
    seed(
      profile: AcpProfile,
      sessionId: string,
      cwd: string,
      messages: Message[],
      replayed: unknown[] = [],
    ) {
      sessions.set(sessionId, { profile, cwd, messages: [...messages], replayed });
    },
    sessionMessages: (sessionId: string) => sessions.get(sessionId)?.messages ?? [],
    update,
    /** The tools the relay listed to this peer once the attempt's grant was installed. */
    tools(peerId: string) {
      const peer = peers.get(peerId);
      if (!peer) throw Error("Unknown peer");
      return peer.tools.promise;
    },
    /** Calls one environment tool through the relay, as the agent would. */
    async callTool(peerId: string, name: string, payload: unknown, commandId: string) {
      const peer = peers.get(peerId);
      if (!peer) throw Error("Unknown peer");
      const id = peer.nextTool++;
      const done = Promise.withResolvers<unknown>();
      peer.calls.set(id, done.resolve);
      peer.toolLines.push({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: { commandId, payload } },
      });
      wake(peer);
      return v.parse(toolResult, await done.promise);
    },
    /** Releases every held frame and lets each peer's poll end. */
    drain() {
      // A request still held gets an error, so nothing in the daemon waits on it during shutdown.
      for (const key of held) {
        const [peerId, id] = v.parse(
          v.tuple([v.string(), v.union([v.string(), v.number()])]),
          JSON.parse(key),
        );
        peers.get(peerId)?.outbox.push(failure(id, -32603, "Fixture closing"));
      }
      draining = true;
      held.clear();
      for (const peer of peers.values()) wake(peer);
    },
    peerIds: () => [...peers.keys()],
    async close() {
      await server.stop(true);
    },
  };
}
export type AcpProfiles = ReturnType<typeof acpProfiles>;
