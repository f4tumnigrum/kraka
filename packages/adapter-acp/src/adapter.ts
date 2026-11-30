import * as v from "valibot";
import type {
  ActionPermit,
  AdapterCapability,
  AdapterCallResult,
  AdapterCommand,
  AdapterInstance,
  AdapterSession,
  CapabilityDeclaration,
  InstanceServiceCommand,
  InstanceServiceResult,
  InvocationResult,
  ProviderAdapter,
  SessionInvocationResult,
} from "@kraka/environment";
import type { AcpConnection, AcpLaunchSpec, AcpTransport } from "./acp";
import { AcpDuplex, type Reply } from "./rpc";
import { initialized, newSession, validated, authMessage } from "./native";
import { AcpSessionHandle } from "./session";
import { acpDeclaration, clientCapabilities, negotiate } from "./negotiation";
import { discoverAcpHistory } from "./history";
import { AcpToolBridge } from "./tools-bridge";
export { AcpSessionHandle } from "./session";
export type AcpAdapterFactory = (
  transport: AcpTransport<AcpConnection>,
) => ProviderAdapter<"acp", AcpSessionHandle>;
type Instance = AdapterInstance<"acp">;
type Session = AdapterSession<"acp", AcpSessionHandle>;
type Options = {
  instance: Instance;
  launch: AcpLaunchSpec;
  declaration: CapabilityDeclaration<"acp">;
  previousEpoch: number;
  /** How long a held control reply may stay open before its operation counts as unknown. */
  controlWait?: number;
};
const listing = v.object({
  modes: v.optional(v.unknown()),
  configOptions: v.optional(v.unknown()),
});
const rejected = (
  reason:
    | "unsupported"
    | "wrongFamily"
    | "notFound"
    | "invalidState"
    | "invalidCapabilitySnapshot"
    | "notAuthenticated",
  message: string | null = null,
) => ({ kind: "rejected", reason, message }) as const;
export function rpcResult(r: Reply) {
  if ("code" in r) throw new Error(r.code === -32000 ? authMessage : "ACP request rejected");
  return r.result;
}
export async function initializeAcp(rpc: AcpDuplex) {
  const call = rpc.request("initialize", { protocolVersion: 1, clientCapabilities });
  await call.written;
  return validated(initialized, rpcResult(await call.reply));
}
export function createAcpAdapter(
  transport: AcpTransport<AcpConnection>,
  options?: Options,
): ProviderAdapter<"acp", AcpSessionHandle> {
  let epoch = options?.previousEpoch ?? 0;
  const owned = new WeakSet<AcpSessionHandle>();
  const declaration =
    options?.declaration ??
    acpDeclaration(
      {
        list: false,
        load: false,
        resume: false,
        image: false,
        embeddedContext: false,
        manualCompact: null,
        authMethods: [],
        agent: null,
      },
      Date.now(),
    );
  function matches(i: Instance) {
    return i.family === "acp" && (!options || options.instance.instanceId === i.instanceId);
  }
  async function invoke<C extends InstanceServiceCommand>(
    i: Instance,
    p: ActionPermit<"acp", C["capability"]>,
    c: C,
  ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
  async function invoke<C extends AdapterCommand>(
    s: Session,
    p: ActionPermit<"acp", C["capability"]>,
    c: C,
  ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
  async function invoke(
    s: Session | Instance,
    p: ActionPermit<"acp", AdapterCapability>,
    c: AdapterCommand,
  ): Promise<AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>> {
    if (!matches(s) || p.family !== s.family) return rejected("wrongFamily");
    if (
      p.instanceId !== s.instanceId ||
      p.capability !== c.capability ||
      p.capabilityVersion !== declaration.version
    )
      return rejected("invalidState");
    if (c.capability === "generateText") return rejected("unsupported");
    const support = declaration.matrix[c.capability];
    if (support.kind === "unsupported") return rejected("unsupported", support.reason);
    if (!("handle" in s) && c.kind === "service" && c.request.kind === "discover") {
      if (!options) return rejected("unsupported");
      const page = await discoverAcpHistory(transport, options.launch, c.request);
      return page.kind === "ok"
        ? { kind: "ok", value: { kind: "service", result: page.value } }
        : page;
    }
    if (!("handle" in s) || !owned.has(s.handle)) return rejected("notFound");
    return s.handle.invoke(c, p);
  }
  return {
    invoke,
    async capabilities(i) {
      return matches(i) ? { kind: "ok", value: declaration } : rejected("wrongFamily");
    },
    async open({ instance, resume, attemptId, setup }) {
      if (!matches(instance)) return rejected("wrongFamily");
      const clear = setup.purpose === "clear";
      if (clear && resume === null) return rejected("invalidState");
      if (
        (!clear &&
          resume !== null &&
          declaration.matrix.resumeSessionAfterProcessExit.kind === "unsupported") ||
        setup.additionalDirectories.length ||
        setup.permission.selected !== "ask" ||
        setup.model.id !== "default" ||
        Object.keys(setup.model.options).length
      )
        return rejected("unsupported");
      if (options && options.launch.workingDirectory !== setup.workingDirectory)
        return rejected("invalidState");
      const spec = options?.launch ?? {
        command: instance.instanceId,
        args: [],
        workingDirectory: setup.workingDirectory,
        environment: setup.environment,
      };
      const connection = await transport.open(spec);
      if (connection.kind === "rejected") return connection;
      const rpc = new AcpDuplex(transport, connection.value);
      let bridge: AcpToolBridge | null = null;
      try {
        const negotiation = negotiate(await initializeAcp(rpc));
        const context = {
          negotiation,
          declaration,
          workingDirectory: setup.workingDirectory,
          controlWait: options?.controlWait ?? 10000,
        };
        if (clear && resume !== null) {
          // A clear needs no old session. It asks this connection for a new one and binds that.
          const handle = new AcpSessionHandle(
            rpc,
            instance,
            resume,
            attemptId,
            ++epoch,
            crypto.randomUUID(),
            {
              ...context,
              attached: false,
              history: { replayed: 0, cursor: null },
              commands: [],
              options: [],
              bridge: null,
            },
          );
          owned.add(handle);
          return { kind: "ok", value: { ...instance, epoch, nativeSessionId: resume, handle } };
        }
        // Resume, load and a new session are separate promises. Resume needs no replay.
        const method =
          resume === null
            ? "session/new"
            : negotiation.resume
              ? "session/resume"
              : negotiation.load
                ? "session/load"
                : null;
        if (!method) {
          await rpc.close();
          return rejected("unsupported");
        }
        bridge = new AcpToolBridge();
        const call = rpc.request(method, {
          cwd: setup.workingDirectory,
          mcpServers: [bridge.server()],
          ...(resume ? { sessionId: resume } : {}),
        });
        // Replayed frames are history. No handle exists yet, so none of them can open a live request.
        const history = { replayed: 0, cursor: null as string | null };
        if (method === "session/load")
          rpc.onNotice = (kind, params, cursor) => {
            const replayed = v.safeParse(v.object({ sessionId: v.string() }), params);
            if (kind !== "session/update" || !replayed.success) return;
            if (replayed.output.sessionId !== resume) return;
            history.replayed++;
            history.cursor = cursor;
            rpc.refreshDeadline(call.id);
          };
        await call.written;
        const result = rpcResult(await call.reply);
        const sessionId = resume === null ? validated(newSession, result).sessionId : resume;
        if (resume !== null)
          validated(v.object({ sessionId: v.optional(v.literal(resume)) }), result);
        if (rpc.failure) throw rpc.failure;
        const listed = v.safeParse(listing, result);
        const handle = new AcpSessionHandle(
          rpc,
          instance,
          sessionId,
          attemptId,
          ++epoch,
          crypto.randomUUID(),
          {
            ...context,
            attached: true,
            history,
            commands: [],
            options: listed.success
              ? [listed.output.modes, listed.output.configOptions].filter((o) => o !== undefined)
              : [],
            bridge,
          },
        );
        owned.add(handle);
        return { kind: "ok", value: { ...instance, epoch, nativeSessionId: sessionId, handle } };
      } catch (e) {
        bridge?.close();
        await rpc.close();
        return e instanceof Error && e.message === authMessage
          ? rejected("notAuthenticated", authMessage)
          : rejected("invalidState", "ACP v1 negotiation or session creation failed");
      }
    },
    events(session, after) {
      if (!owned.has(session.handle) || after !== null) throw Error("ACP event stream unavailable");
      return session.handle.events();
    },
    async close(session) {
      return owned.has(session.handle) ? session.handle.close() : rejected("notFound");
    },
  };
}
