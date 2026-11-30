import { createPrivateKey, sign } from "node:crypto";
import type { McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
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

export const claudeToolServer = "kraka";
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
type Transport = Parameters<McpSdkServerConfigWithInstance["instance"]["connect"]>[0];
type Outgoing = Parameters<Transport["send"]>[0];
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

/** Serves the environment's tools to the CLI as one in-process MCP server over the SDK control channel. */
export function claudeToolBridge(tools: readonly { name: string; configuration: unknown }[]) {
  const first = v.safeParse(configuration, tools[0]?.configuration);
  if (
    !first.success ||
    !tools.every(
      (tool) => known(tool.name) && Bun.deepEquals(tool.configuration, tools[0]?.configuration),
    )
  )
    return null;
  const client = signedClient(first.output);
  const names = tools.map((tool) => tool.name).filter(known);
  const listed = names.map((name) => ({
    name,
    description: "Calls " + EXECUTOR_TOOL_METHODS[name].method + " for this thread and attempt.",
    inputSchema: {
      type: "object",
      properties: { commandId: { type: "string" }, payload: { type: "object" } },
      required: ["commandId", "payload"],
    },
  }));
  async function answer(method: string, params: unknown): Promise<Record<string, unknown>> {
    if (method === "initialize")
      return {
        protocolVersion: v.parse(v.object({ protocolVersion: v.string() }), params).protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: claudeToolServer, version: "1" },
      };
    if (method === "tools/list") return { tools: listed };
    if (method !== "tools/call") throw Error("Unsupported tool request");
    const request = v.parse(call, params);
    if (!names.some((name) => name === request.name) || !known(request.name))
      throw Error("Unknown tool");
    const receipt = await client.send(
      EXECUTOR_TOOL_METHODS[request.name].method,
      request.arguments.payload,
      request.arguments.commandId,
    );
    return {
      content: [{ type: "text", text: JSON.stringify(receipt) }],
      structuredContent: receipt,
      isError: receipt.kind !== "accepted",
    };
  }
  const instance = {
    async connect(transport: Transport) {
      transport.onmessage = (raw) => {
        const request = v.safeParse(message, raw);
        if (!request.success || request.output.method === undefined) return;
        const { id, method, params } = request.output;
        // A notification has no ID and takes no reply.
        if (id === undefined) return;
        const reply = (body: object) =>
          void transport.send(
            v.parse(
              v.custom<Outgoing>(() => true),
              { jsonrpc: "2.0", id, ...body },
            ),
          );
        answer(method, params).then(
          (result) => reply({ result }),
          (error) =>
            reply({
              error: {
                code: -32000,
                message: error instanceof Error ? error.message : "Tool request failed",
              },
            }),
        );
      };
      await transport.start();
    },
  };
  return {
    server: {
      type: "sdk" as const,
      name: claudeToolServer,
      instance: v.parse(
        v.custom<McpSdkServerConfigWithInstance["instance"]>(() => true),
        instance,
      ),
    },
    close: client.close,
  };
}
