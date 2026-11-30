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
  commandId: CommandIdSchema,
  payload: v.record(v.string(), v.unknown()),
});
function known(name: string): name is keyof typeof EXECUTOR_TOOL_METHODS {
  return Object.hasOwn(EXECUTOR_TOOL_METHODS, name);
}

/**
 * Serves the environment's tools to one Pi attempt. The Pi process only forwards the call it was
 * asked to make. This side holds the attempt's private key, signs the request and returns the
 * listener's own receipt.
 */
export function piToolBridge(
  tools: readonly { name: string; configuration: unknown }[],
  attemptId: string,
) {
  const first = v.safeParse(configuration, tools[0]?.configuration);
  if (
    !first.success ||
    first.output.attemptId !== attemptId ||
    !tools.every(
      (tool) => known(tool.name) && Bun.deepEquals(tool.configuration, tools[0]?.configuration),
    )
  )
    return null;
  const settings = first.output;
  const names = tools.map((tool) => tool.name).filter(known);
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
          const proof = v.parse(hello, JSON.parse(String(data)));
          if (
            proof.environmentId !== settings.environmentId ||
            proof.instanceId !== settings.instanceId
          )
            throw Error("Foreign tool listener");
          greeted = true;
          opened.resolve(proof);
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
    names,
    /** Requests leave in sequence order. A call for a tool this attempt was not given is refused unsent. */
    call(raw: string): Promise<CommandReceipt> {
      const request = v.parse(call, JSON.parse(raw));
      const name = request.tool;
      if (!known(name) || !names.includes(name)) throw Error("Unknown kraka tool");
      const result = queue.then(async () => {
        const proof = await connect();
        const waiter = Promise.withResolvers<CommandReceipt>();
        pending.set(request.commandId, waiter);
        const body = {
          kind: "signedRequest",
          protocolVersion: { major: 1, minor: 0 },
          environmentId: proof.environmentId,
          connectionId: proof.connectionId,
          challengeId: proof.challengeId,
          challenge: proof.challenge,
          signer: settings.signer,
          sequence: ++sequence,
          commandId: request.commandId,
          method: EXECUTOR_TOOL_METHODS[name].method,
          payload: request.payload,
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
export type PiToolBridge = NonNullable<ReturnType<typeof piToolBridge>>;
