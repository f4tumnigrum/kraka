import { createPrivateKey, sign, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import {
  AttemptIdSchema,
  CommandIdSchema,
  CommandReceiptSchema,
  EXECUTOR_TOOL_METHODS,
  RequestSignerSchema,
  canonicalJson,
  type CommandReceipt,
} from "@kraka/protocol";
import * as v from "valibot";
import { acpToolRelayCommand, acpToolRelayVariable } from "./tools-relay";

export const acpToolServer = "kraka";
const configuration = v.object({
  environmentId: v.string(),
  instanceId: v.string(),
  endpoint: v.string(),
  attemptId: AttemptIdSchema,
  signer: RequestSignerSchema.options[1],
  privateKey: v.string(),
});
const hello = v.strictObject({
  environmentId: v.string(),
  instanceId: v.string(),
  connectionId: v.string(),
  challengeId: v.string(),
  challenge: v.string(),
});
const call = v.object({
  name: v.string(),
  arguments: v.object({ commandId: CommandIdSchema, payload: v.record(v.string(), v.unknown()) }),
});
const message = v.object({
  id: v.optional(v.union([v.string(), v.number()])),
  method: v.optional(v.string()),
  params: v.optional(v.unknown()),
});
type Tool = { name: string; configuration: unknown };
function known(name: string): name is keyof typeof EXECUTOR_TOOL_METHODS {
  return Object.hasOwn(EXECUTOR_TOOL_METHODS, name);
}

/** One signed connection to the environment's tool listener, under the grant of this attempt. */
function signedClient(settings: v.InferOutput<typeof configuration>) {
  const key = createPrivateKey(settings.privateKey);
  const pending = new Map<string, ReturnType<typeof Promise.withResolvers<CommandReceipt>>>();
  let socket: WebSocket | undefined,
    ready: ReturnType<typeof Promise.withResolvers<v.InferOutput<typeof hello>>> | undefined,
    sequence = 0,
    queue = Promise.resolve();
  function fail(reason: Error) {
    ready?.reject(reason);
    for (const waiter of pending.values()) waiter.reject(reason);
    pending.clear();
  }
  function connect() {
    if (ready) return ready.promise;
    const opened = Promise.withResolvers<v.InferOutput<typeof hello>>();
    void opened.promise.catch(() => {});
    ready = opened;
    const ws = new WebSocket(settings.endpoint);
    socket = ws;
    let greeted = false;
    ws.onerror = () => fail(Error("Tool connection failed"));
    ws.onclose = () => fail(Error("Tool connection closed"));
    ws.onmessage = ({ data }) => {
      try {
        if (!greeted) {
          const first = v.parse(hello, JSON.parse(String(data)));
          if (
            first.environmentId !== settings.environmentId ||
            first.instanceId !== settings.instanceId
          )
            throw Error("Foreign tool listener");
          greeted = true;
          opened.resolve(first);
          return;
        }
        const receipt = v.parse(CommandReceiptSchema, JSON.parse(String(data)));
        const waiter = pending.get(receipt.commandId);
        pending.delete(receipt.commandId);
        waiter?.resolve(receipt);
      } catch {
        fail(Error("Invalid tool reply"));
        ws.close();
      }
    };
    return opened.promise;
  }
  return {
    /** Requests leave in sequence order. The receipt is the listener's own signed-path result. */
    send(method: string, payload: unknown, commandId: CommandReceipt["commandId"]) {
      const result = queue.then(async () => {
        const proof = await connect();
        const waiter = Promise.withResolvers<CommandReceipt>();
        void waiter.promise.catch(() => {});
        pending.set(commandId, waiter);
        const body = {
          kind: "signedRequest",
          protocolVersion: { major: 1, minor: 0 },
          environmentId: proof.environmentId,
          connectionId: proof.connectionId,
          challengeId: proof.challengeId,
          challenge: proof.challenge,
          signer: settings.signer,
          sequence: ++sequence,
          commandId,
          method,
          payload,
        };
        const signature = sign("sha256", Buffer.from(canonicalJson(body)), {
          key,
          dsaEncoding: "ieee-p1363",
        }).toString("base64url");
        socket?.send(JSON.stringify({ ...body, signature }));
        return waiter.promise;
      });
      queue = result.then(
        () => {},
        () => {},
      );
      return result;
    },
    close() {
      fail(Error("Tool connection closed"));
      socket?.close();
    },
  };
}

type Relay = { write(data: string): unknown; end(): unknown };
type RelayState = { buffer: string; admitted: boolean };

/**
 * Serves the environment's tools to an ACP peer as one stdio MCP server. The peer starts a relay
 * process from the session's `mcpServers`. The relay only copies lines to this loopback listener,
 * so the attempt's private key stays in the environment.
 */
export class AcpToolBridge {
  private readonly token = crypto.randomUUID();
  private readonly relays = new Map<Relay, RelayState>();
  private client: ReturnType<typeof signedClient> | null = null;
  private names: (keyof typeof EXECUTOR_TOOL_METHODS)[] = [];
  private readonly listener;
  constructor() {
    const admit = (relay: Relay, line: string) => this.admit(relay, line);
    const relays = this.relays;
    this.listener = Bun.listen<undefined>({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(socket) {
          relays.set(socket, { buffer: "", admitted: false });
        },
        data(socket, chunk) {
          const state = relays.get(socket);
          if (!state) return;
          state.buffer += chunk.toString("utf8");
          for (;;) {
            const end = state.buffer.indexOf("\n");
            if (end < 0) break;
            const line = state.buffer.slice(0, end).replace(/\r$/, "");
            state.buffer = state.buffer.slice(end + 1);
            if (line) admit(socket, line);
          }
        },
        close(socket) {
          relays.delete(socket);
        },
        error(socket) {
          relays.delete(socket);
        },
      },
    });
  }
  /** The `mcpServers` entry of a session. Its environment variable is the only way into the listener. */
  server() {
    const entry = Bun.isStandaloneExecutable
      ? [acpToolRelayCommand]
      : [join(import.meta.dir, "tools-relay-entry.ts")];
    return {
      name: acpToolServer,
      command: process.execPath,
      args: entry,
      env: [{ name: acpToolRelayVariable, value: `${this.listener.port}:${this.token}` }],
    };
  }
  /** Installs the tools of one attempt. Every tool must carry the same private configuration. */
  provide(tools: readonly Tool[]) {
    const first = v.safeParse(configuration, tools[0]?.configuration);
    if (
      !first.success ||
      !tools.every(
        (tool) => known(tool.name) && Bun.deepEquals(tool.configuration, tools[0]?.configuration),
      )
    )
      return false;
    this.client?.close();
    this.client = signedClient(first.output);
    this.names = tools.map((tool) => tool.name).filter(known);
    for (const [relay, state] of this.relays)
      if (state.admitted)
        this.write(relay, { jsonrpc: "2.0", method: "notifications/tools/list_changed" });
    return true;
  }
  private write(relay: Relay, value: object) {
    relay.write(JSON.stringify(value) + "\n");
  }
  private admit(relay: Relay, line: string) {
    const state = this.relays.get(relay);
    if (!state) return;
    if (!state.admitted) {
      const given = Buffer.from(line),
        expected = Buffer.from(this.token);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        relay.end();
        return;
      }
      state.admitted = true;
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      return;
    }
    const request = v.safeParse(message, raw);
    if (!request.success || request.output.method === undefined) return;
    const { id, method, params } = request.output;
    // A notification has no ID and takes no reply.
    if (id === undefined) return;
    this.answer(method, params).then(
      (result) => this.write(relay, { jsonrpc: "2.0", id, result }),
      (error) =>
        this.write(relay, {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32000,
            message: error instanceof Error ? error.message : "Tool request failed",
          },
        }),
    );
  }
  private async answer(method: string, params: unknown): Promise<Record<string, unknown>> {
    if (method === "initialize")
      return {
        protocolVersion: v.parse(v.object({ protocolVersion: v.string() }), params).protocolVersion,
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: acpToolServer, version: "1" },
      };
    if (method === "ping") return {};
    if (method === "tools/list")
      return {
        tools: this.names.map((name) => ({
          name,
          description:
            "Calls " + EXECUTOR_TOOL_METHODS[name].method + " for this thread and attempt.",
          inputSchema: {
            type: "object",
            properties: { commandId: { type: "string" }, payload: { type: "object" } },
            required: ["commandId", "payload"],
          },
        })),
      };
    if (method !== "tools/call") throw Error("Unsupported tool request");
    const request = v.parse(call, params);
    const name = this.names.find((item) => item === request.name);
    if (!name || !this.client) throw Error("Unknown tool");
    const receipt = await this.client.send(
      EXECUTOR_TOOL_METHODS[name].method,
      request.arguments.payload,
      request.arguments.commandId,
    );
    return {
      content: [{ type: "text", text: JSON.stringify(receipt) }],
      structuredContent: receipt,
      isError: receipt.kind !== "accepted",
    };
  }
  close() {
    this.client?.close();
    this.client = null;
    this.names = [];
    for (const relay of this.relays.keys()) relay.end();
    this.relays.clear();
    this.listener.stop(true);
  }
}
