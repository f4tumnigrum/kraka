import type {
  ActionPermit,
  AdapterCapability,
  AdapterCallResult,
  AdapterCommand,
  AdapterInstance,
  AdapterSession,
  InstanceServiceCommand,
  InstanceServiceResult,
  InvocationResult,
  ProviderAdapter,
  SessionInvocationResult,
  AdapterRejectedReason,
} from "@kraka/environment";
import { checkPiAccount, type PiProbe } from "./discovery";
import { discoverPiHistory } from "./history";
import { openPiProcess, type PiLaunch } from "./launch";
import { PiError } from "./native";
import { PiSessionHandle } from "./session";
type Instance = AdapterInstance<"pi">;
type Session = AdapterSession<"pi", PiSessionHandle>;
const ok = <T>(value: T) => ({ kind: "ok", value }) as const;
const reject = (reason: AdapterRejectedReason, message: string | null = null) =>
  ({ kind: "rejected", reason, message }) as const;
/** State the adapters of one probe share, so a file is never opened while its last process still exits. */
export type PiShared = { closing: Set<Promise<unknown>> };
export function createPiAdapter(
  instance: Instance,
  launch: PiLaunch,
  probe: PiProbe,
  previousEpoch = 0,
  options: {
    /** Opens a saved file with the model it recorded. The caller changes it with an explicit command. */
    keepModel?: boolean;
    shared?: PiShared;
  } = {},
): ProviderAdapter<"pi", PiSessionHandle> {
  let epoch = previousEpoch;
  const closing = options.shared?.closing ?? new Set<Promise<unknown>>();
  const handles = new WeakSet<PiSessionHandle>();
  const matches = (i: Instance) =>
    i.family === instance.family && i.instanceId === instance.instanceId;
  const known = (model: string) => !!probe.models?.models.some((m) => m.id === model);
  const owns = (s: Session) =>
    matches(s) &&
    handles.has(s.handle) &&
    s.epoch === s.handle.epoch &&
    s.nativeSessionId === s.handle.nativeSessionId;
  async function invoke<C extends InstanceServiceCommand>(
    i: Instance,
    p: ActionPermit<"pi", NoInfer<C["capability"]>>,
    cmd: C,
  ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
  async function invoke<C extends AdapterCommand>(
    s: Session,
    p: ActionPermit<"pi", NoInfer<C["capability"]>>,
    cmd: C,
  ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
  async function invoke(
    target: Instance | Session,
    permit: ActionPermit<"pi", AdapterCapability>,
    cmd: AdapterCommand,
  ): Promise<AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>> {
    if (
      !matches(target) ||
      !matches(permit) ||
      permit.capabilityVersion !== probe.declaration.version ||
      permit.capability !== cmd.capability
    )
      return reject("invalidCapabilitySnapshot");
    if (
      cmd.capability === "generateText" ||
      probe.declaration.matrix[cmd.capability].kind === "unsupported" ||
      !Bun.deepEquals(permit.support, probe.declaration.matrix[cmd.capability])
    )
      return reject("unsupported");
    if (!("handle" in target)) {
      if (cmd.kind === "service" && cmd.request.kind === "discover") {
        if (cmd.request.instance.instanceId !== instance.instanceId)
          return reject("invalidCapabilitySnapshot");
        const page = await discoverPiHistory(launch, cmd.request);
        return page.kind === "ok" ? ok({ kind: "service", result: page.value }) : page;
      }
      if (cmd.capability === "listModels" && probe.models)
        return ok({ kind: "service", result: probe.models });
      if (cmd.capability === "checkAuthentication") {
        // Asked again on each call. The probe's answer may be older than the credentials.
        const model = probe.models?.models.find((m) => m.isDefault) ?? probe.models?.models[0];
        const status = model
          ? await checkPiAccount(launch, model.id)
          : ({ state: "unknown", verifiedAt: null } as const);
        return ok({
          kind: "service",
          result: { status, account: status.state === "yes" ? probe.account : null },
        });
      }
      return reject("unsupported");
    }
    if (!owns(target))
      return reject(cmd.kind === "deliverAnswer" ? "requestExpired" : "invalidState");
    const h = target.handle;
    try {
      switch (cmd.kind) {
        case "deliverInput":
          return ok(await h.deliver(cmd));
        case "deliverAnswer":
          return ok(await h.answer(cmd));
        case "stop":
          return ok(await h.stop(cmd));
        case "steer":
          return ok(await h.steer(cmd));
        case "inspect":
          return cmd.subject === "input"
            ? ok(h.inspectInput(cmd.attemptId))
            : reject("unsupported");
        case "setPermission":
          return ok(h.setPermission(cmd.selected, probe.declaration.permission.modes));
        case "rewind":
          return ok(await h.rewind(cmd, () => permit.stillAllowed?.() !== false));
        case "nativeAction":
          if (cmd.action === "clear") return ok(await h.clear(cmd.deliveryId, cmd.threadId));
          if (cmd.action === "fork") return ok(await h.fork(cmd));
          // A weak root names no native entry. Only the whole active branch can be read.
          if (cmd.action === "readHistory")
            return cmd.target === null
              ? ok(await h.readHistory())
              : ok({ kind: "history", rows: [], next: null });
          return reject("unsupported", "Pi rewinds through the rollback command");
        case "service": {
          const request = cmd.request;
          switch (request.kind) {
            case "compact":
              return ok(await h.compact(cmd.deliveryId, request.threadId, request.instructions));
            case "changeModel":
              return known(request.model.id)
                ? ok(await h.changeModel(request.model))
                : reject("notFound", "The model is not in this instance's catalog");
            case "setModelOptions":
              return ok(await h.setModelOptions(request.options));
            case "usage":
              return ok(await h.usage(request.scope));
            case "cost":
              return ok(await h.cost(request.scope));
            case "provideTools":
              return ok(h.provideTools(request.tools));
            default:
              return reject("unsupported");
          }
        }
        default:
          return reject("unsupported");
      }
    } catch (error) {
      return error instanceof PiError
        ? reject(error.reason, error.message)
        : reject("unsafeToRetry", "Pi operation could not be verified");
    }
  }
  return {
    async capabilities(i) {
      return matches(i) ? ok(probe.declaration) : reject("wrongFamily");
    },
    async open({ instance: i, attemptId, resume, setup }) {
      if (!matches(i)) return reject("wrongFamily");
      if (
        setup.additionalDirectories.length ||
        setup.workingDirectory !== launch.cwd ||
        (!options.keepModel && !known(setup.model.id)) ||
        Object.values(probe.declaration.readiness).some((l) => l.state !== "yes") ||
        !probe.declaration.permission.modes.includes(setup.permission.selected) ||
        Object.keys(setup.environment).length > 0
      )
        return reject("unsupported");
      try {
        if ((await checkPiAccount(launch, setup.model.id)).state !== "yes")
          return reject("notAuthenticated");
        await Promise.allSettled([...closing]);
        const process = await openPiProcess(launch, ++epoch, setup.permission.selected, {
          kind: "session",
          resume,
          model: setup.model.id,
        });
        const handle = new PiSessionHandle(process, instance, attemptId, launch);
        // A resumed file keeps its own model and level. The selection of this open is applied to it.
        if (
          !options.keepModel &&
          (handle.model !== setup.model.id || Object.keys(setup.model.options).length)
        ) {
          const applied = await handle.selectModel(setup.model).catch(async (error) => {
            await handle.close();
            throw error;
          });
          if (!applied.complete) {
            await handle.close();
            return reject("unsupported", applied.reason);
          }
        }
        handles.add(handle);
        return ok({
          ...instance,
          nativeSessionId: handle.nativeSessionId,
          epoch: handle.epoch,
          handle,
        });
      } catch (error) {
        return error instanceof PiError
          ? reject(error.reason, error.message)
          : reject("invalidState", "Pi session could not be verified");
      }
    },
    invoke,
    async *events(session, after) {
      if (!owns(session)) throw Error("Foreign Pi handle");
      yield* session.handle.events(after);
    },
    async close(session) {
      if (!owns(session)) return reject("invalidState");
      const closed = session.handle.close();
      closing.add(closed);
      try {
        await closed;
      } finally {
        closing.delete(closed);
      }
      return ok(undefined);
    },
  };
}
export type PiAdapterFactory = typeof createPiAdapter;
