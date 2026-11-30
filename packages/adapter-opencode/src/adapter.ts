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
import { ServiceOwner, databaseIdentity } from "./service";
import { declaration } from "./capabilities";
import { sessionInfo } from "./wire";
import { permissionRules } from "./translate";
import { OpenCodeLogins, checkAuthentication, discover, listModels, readLimits } from "./instance";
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
  logins?: OpenCodeLogins;
  /** The opaque account the last probe verified, for discovery pages and catalog checks. */
  account?: string | null;
};
export type OpenCodeAdapterFactory = typeof createOpenCodeAdapter;
const reject = (reason: AdapterRejectedReason, message: string | null = null) =>
  ({ kind: "rejected", reason, message }) as const;
type Rule = { action: string; resource: string; effect: string };
/**
 * The rules a session should carry for this turn: every exact-resource rule already saved on it
 * (this-session approvals and additional directories), then the selected mode's wildcards.
 */
export function sessionRules(mode: string, saved: readonly Rule[], directories: readonly string[]) {
  const exact = [
    ...directories.map((directory) => ({
      action: "external_directory",
      resource: directory,
      effect: "allow",
    })),
    ...saved.filter((rule) => rule.resource !== "*"),
  ];
  const unique = exact.filter(
    (rule, index) => exact.findIndex((other) => Bun.deepEquals(other, rule)) === index,
  );
  return [...unique, ...permissionRules(mode)];
}
export function createOpenCodeAdapter(
  options?: Options,
): ProviderAdapter<"opencode", OpenCodeSessionHandle> {
  const sessions = new WeakSet<OpenCodeSessionHandle>();
  const caps = options?.declaration ?? declaration(true, Date.now(), "open");
  const defaultOwners = new Map<string, ServiceOwner>();
  const logins = options?.logins ?? new OpenCodeLogins();
  const match = (i: Instance) =>
    i.family === "opencode" && (!options || options.instance.instanceId === i.instanceId);
  let epoch = options?.previousEpoch ?? 0;
  async function instanceService(
    request: Exclude<InstanceServiceCommand["request"], { kind: "generateText" }>,
  ): Promise<AdapterCallResult<InstanceServiceResult<InstanceServiceCommand>>> {
    if (!options) return reject("notFound");
    let lease: Awaited<ReturnType<ServiceOwner["borrow"]>> | undefined;
    try {
      lease = await options.owner.borrow();
      const service = lease.value,
        now = Date.now();
      const result = (value: InstanceServiceResult<InstanceServiceCommand>["result"]) =>
        ({ kind: "ok", value: { kind: "service", result: value } }) as const;
      switch (request.kind) {
        case "checkAuthentication": {
          if (request.authorize?.() === false) return reject("invalidState");
          return result(await checkAuthentication(service, now));
        }
        case "listModels": {
          const expected = request.verifiedAccount;
          if (expected) {
            if (!expected.authorize()) return reject("invalidState");
            const seen = await checkAuthentication(service, now);
            if (seen.status.state !== "yes" || seen.account !== expected.expectedAccount)
              return reject("notAuthenticated", "The verified account changed");
          }
          return result(await listModels(service, options.cwd, now));
        }
        case "quota": {
          const read = await readLimits(service, now, request.signal);
          return read ? result(read) : reject("unsupported", "No Console workspace is connected");
        }
        case "login":
        case "cancelLogin":
          return result(await logins.invoke(service, request));
        default: {
          const info = await service.info();
          return result(
            await discover(
              service,
              request,
              options.account ?? "opencode-service",
              databaseIdentity(info) ?? service.url,
            ),
          );
        }
      }
    } catch (error) {
      return reject(
        "operationRejected",
        error instanceof Error ? error.message : "OpenCode instance service failed",
      );
    } finally {
      await lease?.release();
    }
  }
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
  ): Promise<
    AdapterCallResult<
      | InvocationResult
      | InstanceServiceResult<InstanceServiceCommand>
      | SessionInvocationResult<AdapterCommand>
    >
  > {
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
    if (!("handle" in s)) {
      if (c.kind !== "service") return reject("notFound");
      const request = c.request;
      if (
        request.kind === "checkAuthentication" ||
        request.kind === "listModels" ||
        request.kind === "quota" ||
        request.kind === "login" ||
        request.kind === "cancelLogin" ||
        request.kind === "discover"
      )
        return instanceService(request);
      return reject("notFound");
    }
    const h = s.handle;
    if (!sessions.has(h)) return reject("notFound");
    if (h.controller.signal.aborted) return reject("alreadyClosed");
    if (s.nativeSessionId !== h.binding.nativeSessionId || s.epoch !== h.binding.epoch)
      return reject("invalidState");
    switch (c.kind) {
      case "inspect":
        return h.inspect(c);
      case "deliverInput":
      case "steer":
        return h.send(c);
      case "stop":
        return h.stop(c);
      case "deliverAnswer":
        return h.answer(c);
      case "setPermission":
        return h.setPermission(c);
      case "rewind":
        return h.rewind(c, () => p.stillAllowed?.() !== false);
      case "nativeAction":
        if (c.action === "readHistory") return h.readHistory(c.target, c.deliveryId);
        if (c.action === "fork") return h.fork(c.target);
        if (c.action === "clear") return h.clear(c.deliveryId, c.threadId);
        // A rollback names its rounds, so it arrives as a rewind.
        return reject("unsupported");
      case "service": {
        const request = c.request;
        switch (request.kind) {
          case "compact":
            return h.compact(c.deliveryId, request);
          case "changeModel":
            return h.changeModel(request.model);
          case "setModelOptions":
            return h.changeModel({ id: h.model?.id ?? "default", options: request.options });
          case "provideTools":
            return h.provideTools(request.tools);
          case "usage":
            return request.scope === "session" ? h.usage("usage") : reject("unsupported");
          case "cost":
            return request.scope === "session" ? h.usage("cost") : reject("unsupported");
          case "stopChild":
            // A child session has no stop receipt of its own to prove which execution ended.
            return reject("unsupported", "OpenCode has no verified stop for one child session");
          default:
            return reject("unsupported");
        }
      }
      default:
        return reject("unsupported");
    }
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
      if (!caps.permission.modes.includes(setup.permission.selected)) return reject("unsupported");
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
        handle = new OpenCodeSessionHandle(lease, binding, attemptId, identity, {
          database: databaseIdentity(info),
          local: lease.value.local,
          title: setup.threadTitle ?? "",
          permission: setup.permission,
        });
        await handle.subscribe();
        const mode = setup.permission.selected,
          directories = setup.additionalDirectories;
        let permissions = sessionRules(mode, [], directories);
        let raw = resume
          ? await handle.request(handle.path(""))
          : await handle.request("/api/session", {
              id: nativeSessionId,
              title: setup.threadTitle ?? "",
              location: { directory: setup.workingDirectory },
              permissions,
            });
        let { data } = v.parse(sessionInfo, raw);
        if (resume) {
          // Each turn starts under the mode now selected. Saved exact-resource rules are kept.
          permissions = sessionRules(mode, data.permissions, directories);
          if (data.id === nativeSessionId && !Bun.deepEquals(data.permissions, permissions)) {
            raw = await handle.request(handle.path(""), { permissions }, "PATCH");
            ({ data } = v.parse(sessionInfo, raw));
          }
        }
        if (
          data.id !== nativeSessionId ||
          data.location.directory !== setup.workingDirectory ||
          !Bun.deepEquals(data.permissions, permissions)
        )
          throw Error("OpenCode session binding or permission mismatch");
        if (data.model) handle.model = data.model;
        const variant = setup.model.options.variant;
        const wanted = {
          id: setup.model.id,
          variant: typeof variant === "string" ? variant : null,
        };
        if (Object.keys(setup.model.options).some((key) => key !== "variant"))
          throw Error("Unsupported OpenCode model option");
        // The selected model and variant are written before this session's next dispatch.
        if (!Bun.deepEquals(handle.model ?? { id: "default", variant: null }, wanted))
          await handle.applyModel(setup.model);
        if (resume) await handle.restoreRequests();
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
      if (!sessions.has(s.handle)) throw Error("Unavailable OpenCode cursor");
      // A cursor this handle never issued is answered from durable history.
      if (after !== null) s.handle.resync();
      return s.handle.events();
    },
    async close(s, reason) {
      if (!sessions.has(s.handle)) return reject("notFound");
      await s.handle.close(reason);
      return { kind: "ok", value: undefined };
    },
  };
}
