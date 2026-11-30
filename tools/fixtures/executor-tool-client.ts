import { createPrivateKey, sign } from "node:crypto";
import * as v from "valibot";
import {
  AttemptIdSchema,
  CommandIdSchema,
  EXECUTOR_TOOL_METHODS,
  RequestSignerSchema,
  WorkspaceTargetSchema,
  type SignedRequest,
} from "@kraka/protocol";
import { connectCommands } from "../../packages/cli-client/src/first-send";
const config = v.object({
  environmentId: v.string(),
  instanceId: v.string(),
  endpoint: v.string(),
  checkoutTarget: v.optional(WorkspaceTargetSchema),
  attemptId: AttemptIdSchema,
  signer: RequestSignerSchema.options[1],
  privateKey: v.string(),
});
const message = v.variant("action", [
  v.object({
    action: v.literal("install"),
    attempt: AttemptIdSchema,
    tools: v.array(v.object({ name: v.string(), configuration: config })),
  }),
  v.object({
    action: v.literal("call"),
    attempt: AttemptIdSchema,
    name: v.string(),
    payload: v.unknown(),
    id: CommandIdSchema,
    /** Send on a new connection of the same grant, as a client does after a lost reply. */
    fresh: v.optional(v.boolean()),
  }),
  v.object({ action: v.literal("close") }),
]);
const sessions = new Map<
  string,
  {
    client: Awaited<ReturnType<typeof connectCommands>>;
    reconnect: () => ReturnType<typeof connectCommands>;
    extra: Awaited<ReturnType<typeof connectCommands>>[];
    target: v.InferOutput<typeof WorkspaceTargetSchema> | undefined;
    methods: Map<string, SignedRequest["method"]>;
  }
>();
process.on("message", async (raw) => {
  try {
    const msg = v.parse(message, raw);
    if (msg.action === "install") {
      const settings = msg.tools[0]?.configuration;
      if (
        !settings ||
        settings.attemptId !== msg.attempt ||
        !msg.tools.every((t) => Bun.deepEquals(t.configuration, settings))
      )
        throw Error("Invalid private tool configuration");
      const key = createPrivateKey(settings.privateKey);
      const reconnect = () =>
        connectCommands(settings, settings.signer, async (bytes) =>
          sign("sha256", Buffer.from(bytes), { key, dsaEncoding: "ieee-p1363" }).toString(
            "base64url",
          ),
        );
      const client = await reconnect();
      const methods = new Map<string, SignedRequest["method"]>();
      for (const [name, method] of Object.entries(EXECUTOR_TOOL_METHODS))
        if (msg.tools.some((t) => t.name === name)) methods.set(name, method.method);
      sessions.set(msg.attempt, {
        client,
        reconnect,
        extra: [],
        methods,
        target: settings.checkoutTarget,
      });
      process.send?.({ event: "installed", attempt: msg.attempt });
    } else if (msg.action === "call") {
      const session = sessions.get(msg.attempt);
      const method =
        session?.methods.get(msg.name) ?? (msg.name === "readAnswer" ? "todo.readAnswer" : null);
      if (!session || !method) throw Error("Private tool was not installed");
      const payload =
        msg.name === "listBranches" && Bun.deepEquals(msg.payload, {})
          ? { target: session.target }
          : msg.payload;
      let client = session.client;
      if (msg.fresh) {
        client = await session.reconnect();
        session.extra.push(client);
      }
      const { receipt } = await client.send(method, payload, msg.id);
      process.send?.({
        event: "completed",
        id: msg.id,
        attempt: msg.attempt,
        name: msg.name,
        receipt,
      });
    } else {
      for (const session of sessions.values())
        for (const client of [session.client, ...session.extra]) client.close();
      process.disconnect?.();
    }
  } catch (e) {
    process.send?.({ event: "error", reason: e instanceof Error ? e.message : "Peer failure" });
  }
});
process.on("disconnect", () => process.exit(0));
