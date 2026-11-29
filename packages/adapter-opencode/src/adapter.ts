import * as v from "valibot";
import { NativeSessionIdSchema, type InstancePermission } from "@kraka/protocol";
import type {
  ProviderAdapter,
  AdapterInstance,
  AdapterSession,
  AdapterCallResult,
  InstanceServiceCommand,
  InstanceServiceResult,
  AdapterCommand,
  ActionPermit,
  AdapterCapability,
  SessionInvocationResult,
  InvocationResult,
  CapabilityDeclaration,
  AdapterRejectedReason,
} from "@kraka/environment";
import { OpenCodeSessionHandle } from "./session";
import { ServiceOwner } from "./service";
import { declaration } from "./capabilities";
import { sessionInfo } from "./wire";
export { OpenCodeSessionHandle } from "./session";
type Instance = AdapterInstance<"opencode">;
type Session = AdapterSession<"opencode", OpenCodeSessionHandle>;
type Options = {
  owner: ServiceOwner;
  cwd: string;
  instance: Instance;
  declaration: CapabilityDeclaration<"opencode">;
  previousEpoch: number;
  permission: InstancePermission;
};
export type OpenCodeAdapterFactory = typeof createOpenCodeAdapter;
const reject = (reason: AdapterRejectedReason, message: string | null = null) =>
  ({ kind: "rejected", reason, message }) as const;
export function createOpenCodeAdapter(
  options?: Options,
): ProviderAdapter<"opencode", OpenCodeSessionHandle> {
  const sessions = new WeakSet<OpenCodeSessionHandle>();
  const caps = options?.declaration ?? declaration(true, Date.now(), "open");
  const defaultOwners = new Map<string, ServiceOwner>();
  const match = (i: Instance) =>
    i.family === "opencode" && (!options || options.instance.instanceId === i.instanceId);
  let epoch = options?.previousEpoch ?? 0;
  async function invoke<C extends InstanceServiceCommand>(
    s: Instance,
    p: ActionPermit<"opencode", C["capability"]>,
    c: C,
  ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
  async function invoke<C extends AdapterCommand>(
    s: Session,
    p: ActionPermit<"opencode", C["capability"]>,
    c: C,
  ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
  async function invoke(
    s: Session | Instance,
    p: ActionPermit<"opencode", AdapterCapability>,
    c: AdapterCommand,
  ): Promise<AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>> {
    if (!match(s) || p.family !== s.family) return reject("wrongFamily");
    if (
      p.instanceId !== s.instanceId ||
      p.capability !== c.capability ||
      p.capabilityVersion !== caps.version ||
      p.stillAllowed?.() === false
    )
      return reject("invalidState");
    if (c.capability === "generateText" || caps.matrix[c.capability].kind === "unsupported")
      return reject("unsupported");
    if (!("handle" in s) || !sessions.has(s.handle)) return reject("notFound");
    if (s.handle.controller.signal.aborted) return reject("alreadyClosed");
    if (
      s.nativeSessionId !== s.handle.binding.nativeSessionId ||
      s.epoch !== s.handle.binding.epoch
    )
      return reject("invalidState");
    if (c.kind === "inspect") return s.handle.inspect(c);
    if (c.kind === "nativeAction" && c.action === "readHistory" && c.target === null)
      return s.handle.readHistory();
    if (c.kind === "deliverInput" || c.kind === "steer") return s.handle.send(c);
    return reject("unsupported");
  }
  return {
    invoke,
    async capabilities(i) {
      return match(i) ? { kind: "ok", value: caps } : reject("wrongFamily");
    },
    async open({ instance, attemptId, setup, resume }) {
      if (!match(instance)) return reject("wrongFamily");
      if (
        options &&
        (!Bun.deepEquals(options.permission, setup.permission) ||
          options.cwd !== setup.workingDirectory)
      )
        return reject("invalidState");
      if (
        !caps.permission.modes.includes(setup.permission.selected) ||
        setup.additionalDirectories.length ||
        setup.model.id !== "default" ||
        Object.keys(setup.model.options).length
      )
        return reject("unsupported");
      const owner =
        options?.owner ??
        defaultOwners.get(instance.instanceId) ??
        new ServiceOwner({
          endpoint: null,
          executable: "opencode",
          args: [],
          cwd: setup.workingDirectory,
          environment: { ...setup.environment },
        });
      if (!options) defaultOwners.set(instance.instanceId, owner);
      let handle: OpenCodeSessionHandle | undefined;
      let lease: Awaited<ReturnType<typeof owner.borrow>> | undefined;
      try {
        lease = await owner.borrow();
        const info = await lease.value.info();
        if (!/^2\./.test(info.version)) throw Error("Unsupported OpenCode version");
        const nativeSessionId =
          resume ?? v.parse(NativeSessionIdSchema, "ses_" + attemptId.replaceAll("-", ""));
        const binding = {
          ...instance,
          nativeSessionId,
          epoch: ++epoch,
          directory: setup.workingDirectory,
        };
        const identity = JSON.stringify([
          instance.instanceId,
          lease.value.url,
          info.pid,
          info.paths.tmp,
        ]);
        handle = new OpenCodeSessionHandle(lease, binding, attemptId, identity);
        await handle.subscribe();
        const mode = setup.permission.selected;
        const permissions =
          mode === "open"
            ? [{ action: "*", resource: "*", effect: "allow" }]
            : ["shell", "edit", "external_directory"].map((action) => ({
                action,
                resource: "*",
                effect: action === "edit" && mode === "edits" ? "allow" : "ask",
              }));
        const raw = resume
          ? await handle.request(handle.path(""))
          : await handle.request("/api/session", {
              id: nativeSessionId,
              title: setup.threadTitle ?? "",
              location: { directory: setup.workingDirectory },
              permissions,
            });
        const { data } = v.parse(sessionInfo, raw);
        if (
          data.id !== nativeSessionId ||
          data.location.directory !== setup.workingDirectory ||
          !Bun.deepEquals(data.permissions, permissions)
        )
          throw Error("OpenCode session binding or permission mismatch");
        sessions.add(handle);
        return {
          kind: "ok",
          value: { ...instance, nativeSessionId, epoch: binding.epoch, handle },
        };
      } catch (e) {
        if (handle) await handle.close("shutdown");
        else await lease?.release(true);
        return reject(
          "invalidState",
          e instanceof Error ? e.message : "OpenCode session unavailable",
        );
      }
    },
    events(s, after) {
      if (!sessions.has(s.handle) || after !== null) throw Error("Unavailable OpenCode cursor");
      return s.handle.events();
    },
    async close(s, reason) {
      if (!sessions.has(s.handle)) return reject("notFound");
      await s.handle.close(reason);
      return { kind: "ok", value: undefined };
    },
  };
}
