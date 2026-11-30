import { createPrivateKey, sign } from "node:crypto";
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
  tool: v.string(),
  callId: v.optional(v.nullable(v.string())),
  arguments: v.object({ commandId: CommandIdSchema, payload: v.record(v.string(), v.unknown()) }),
});
function known(name: string): name is keyof typeof EXECUTOR_TOOL_METHODS {
  return Object.hasOwn(EXECUTOR_TOOL_METHODS, name);
}
/**
 * Dynamic tools are declared when a native thread starts, before the environment grants any.
 * Every tool takes the same two arguments, so the declaration needs no grant.
 */
export const codexDynamicTools = Object.keys(EXECUTOR_TOOL_METHODS)
  .filter(known)
  .map((name) => ({
    name,
    description: "Calls " + EXECUTOR_TOOL_METHODS[name].method + " for this thread and attempt.",
    inputSchema: {
      type: "object",
      properties: { commandId: { type: "string" }, payload: { type: "object" } },
      required: ["commandId", "payload"],
    },
  }));
/** The body of a `DynamicToolCallResponse`. */
export type ToolCallResponse = {
  contentItems: { type: "inputText"; text: string }[];
  success: boolean;
};
export const toolRefusal = (text: string): ToolCallResponse => ({
  contentItems: [{ type: "inputText", text }],
  success: false,
});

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

/** Answers Codex `item/tool/call` requests with the environment's signed receipt for the same call. */
export function codexToolBridge(tools: readonly { name: string; configuration: unknown }[]) {
  const first = v.safeParse(configuration, tools[0]?.configuration);
  if (
    !first.success ||
    !tools.every(
      (tool) => known(tool.name) && Bun.deepEquals(tool.configuration, tools[0]?.configuration),
    )
  )
    return null;
  const client = signedClient(first.output);
  const names = new Set(tools.map((tool) => tool.name));
  return {
    async call(params: unknown): Promise<ToolCallResponse> {
      const request = v.safeParse(call, params);
      if (!request.success) return toolRefusal("The call needs a commandId and a payload object");
      const { tool, arguments: args } = request.output;
      if (!names.has(tool) || !known(tool)) return toolRefusal("Unknown tool " + tool);
      try {
        const receipt = await client.send(
          EXECUTOR_TOOL_METHODS[tool].method,
          args.payload,
          args.commandId,
        );
        return {
          contentItems: [{ type: "inputText", text: JSON.stringify(receipt) }],
          success: receipt.kind === "accepted",
        };
      } catch (error) {
        return toolRefusal(error instanceof Error ? error.message : "Tool request failed");
      }
    },
    close: client.close,
  };
}
export type CodexToolBridge = NonNullable<ReturnType<typeof codexToolBridge>>;
