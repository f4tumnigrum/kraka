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
import { authMessage, decodeSessionSetup, type AcpConfigOption } from "./native";
import { AcpSessionHandle, type AcpFamilyName } from "./session";
import {
  AcpVersionError,
  acpDeclaration,
  acpProtocolVersion,
  clientCapabilities,
  negotiate,
  signInStep,
} from "./negotiation";
import { discoverAcpHistory } from "./history";
import { AcpToolBridge } from "./tools-bridge";
import type { AcpAgentProfile } from "./profiles";
export { AcpSessionHandle } from "./session";

type Options<F extends AcpFamilyName> = {
  instance: AdapterInstance<F>;
  launch: AcpLaunchSpec;
  declaration: CapabilityDeclaration<F>;
  previousEpoch: number;
  controlWait?: number;
  profile?: AcpAgentProfile | null;
  onOptions?: (options: readonly AcpConfigOption[]) => void;
};
type Reason =
  | "unsupported"
  | "wrongFamily"
  | "notFound"
  | "invalidState"
  | "invalidCapabilitySnapshot"
  | "notAuthenticated"
  | "usageLimited"
  | "operationRejected";
const rejected = (reason: Reason, message: string | null = null) =>
  ({ kind: "rejected", reason, message }) as const;

export class AcpRejected extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}
export function rpcResult(r: Reply) {
  if ("code" in r) throw new AcpRejected(r.code, r.code === -32000 ? authMessage : r.message);
  return r.result;
}
export const clientInfo = { name: "kraka", version: "1" } as const;
export async function initializeAcp(rpc: AcpDuplex) {
  const call = rpc.request("initialize", {
    protocolVersion: acpProtocolVersion,
    clientCapabilities,
    clientInfo,
  });
  await call.written;
  return negotiate(rpcResult(await call.reply));
}
const sessionTimeout = 60000;

export function createAcpAdapter<F extends AcpFamilyName = "acp">(
  transport: AcpTransport<AcpConnection>,
  options?: Options<F>,
  family: F = "acp" as F,
): ProviderAdapter<F, AcpSessionHandle<F>> {
  type Instance = AdapterInstance<F>;
  type Session = AdapterSession<F, AcpSessionHandle<F>>;
  let epoch = options?.previousEpoch ?? 0;
  const owned = new WeakSet<AcpSessionHandle<F>>();
  const declaration =
    options?.declaration ??
    acpDeclaration<F>(null, Date.now(), 1, {
      family,
      failure: "No ACP command was registered for this adapter.",
    });
  function matches(i: Instance) {
    return i.family === family && (!options || options.instance.instanceId === i.instanceId);
  }
  async function invoke<C extends InstanceServiceCommand>(
    i: Instance,
    p: ActionPermit<F, C["capability"]>,
    c: C,
  ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
  async function invoke<C extends AdapterCommand>(
    s: Session,
    p: ActionPermit<F, C["capability"]>,
    c: C,
  ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
  async function invoke(
    s: Session | Instance,
    p: ActionPermit<F, AdapterCapability>,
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
        !clear &&
        resume !== null &&
        declaration.matrix.resumeSessionAfterProcessExit.kind === "unsupported"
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
      let handle: AcpSessionHandle<F> | null = null;
      let negotiated: Awaited<ReturnType<typeof initializeAcp>> | null = null;
      try {
        const negotiation = await initializeAcp(rpc);
        negotiated = negotiation;
        if (setup.additionalDirectories.length && !negotiation.additionalDirectories) {
          await rpc.close();
          return rejected(
            "unsupported",
            "The agent does not advertise sessionCapabilities.additionalDirectories.",
          );
        }
        const context = {
          negotiation,
          declaration,
          workingDirectory: setup.workingDirectory,
          controlWait: options?.controlWait ?? 10000,
          profile: options?.profile ?? null,
          permission: setup.permission,
          ...(options?.onOptions ? { onOptions: options.onOptions } : {}),
        };
        if (clear && resume !== null) {
          handle = new AcpSessionHandle<F>(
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
        const call = rpc.request(
          method,
          {
            cwd: setup.workingDirectory,
            mcpServers: [bridge.server()],
            ...(setup.additionalDirectories.length
              ? { additionalDirectories: [...setup.additionalDirectories] }
              : {}),
            ...(resume ? { sessionId: resume } : {}),
          },
          { timeout: sessionTimeout },
        );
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
        const result = decodeSessionSetup(rpcResult(await call.reply));
        const sessionId = resume ?? result.sessionId;
        if (
          sessionId === null ||
          (resume !== null && result.sessionId !== null && result.sessionId !== resume)
        )
          throw new AcpRejected(-32603, "The agent answered without the session ID.");
        if (rpc.failure) throw rpc.failure;
        handle = new AcpSessionHandle<F>(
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
            modes: result.modes,
            options: result.options ?? [],
            bridge,
          },
        );
        if (result.options) options?.onOptions?.(result.options);
        if (setup.permission.selected !== "ask") {
          const applied = await handle.applyPermission(setup.permission.selected);
          if (applied.kind === "rejected") {
            await handle.close();
            return applied;
          }
        }
        const model = await handle.applyModel(setup.model);
        if (model.kind === "rejected") {
          await handle.close();
          return model;
        }
        owned.add(handle);
        return { kind: "ok", value: { ...instance, epoch, nativeSessionId: sessionId, handle } };
      } catch (e) {
        bridge?.close();
        await rpc.close();
        if (e instanceof AcpVersionError) return rejected("unsupported", e.message);
        if (e instanceof AcpRejected && e.code === -32000) {
          const step = signInStep(spec, negotiated, options?.profile);
          return rejected("notAuthenticated", step ? `Sign in by running: ${step}` : authMessage);
        }
        if (e instanceof AcpRejected && e.code === -32002)
          return rejected("notFound", "The agent does not know this session.");
        if (e instanceof AcpRejected && e.code === -32601)
          return rejected("unsupported", "The agent does not implement this session method.");
        return rejected(
          "invalidState",
          e instanceof Error && e.message
            ? `ACP v1 negotiation or session creation failed: ${e.message.slice(0, 300)}`
            : "ACP v1 negotiation or session creation failed",
        );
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
