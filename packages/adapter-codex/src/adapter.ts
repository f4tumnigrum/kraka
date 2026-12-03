import { discoverCodexHistory } from "./history";
import * as v from "valibot";
import { rewindCodex } from "./rollback";
import { forkCodex, revertCodex } from "./session-actions";
import { codexInput } from "./input";
import { codexDynamicTools, codexToolBridge } from "./tools-bridge";
import { PermissionModeSchema, type AttemptId } from "@kraka/protocol";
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
  SessionSetup,
} from "@kraka/environment";
import {
  verifiedQuotaAccount,
  QuotaAccountChanged,
  readCodexQuota,
  readSessionFee,
} from "./account-usage";
import { CodexLogins, checkAccount, requireAccess } from "./login";
import { OwnedChild } from "@kraka/environment";
import { CodexConnection, type Launch } from "./stdio";
import { NativeError, object } from "./native";
import {
  accountFingerprint,
  listModels,
  openThread,
  selectedModel,
  type CodexProbe,
} from "./discovery";
const modeRank = { ask: 0, edits: 1, open: 2 } as const;
import { denied, ok } from "./call-results";
import { CodexSessionHandle } from "./session-handle";
type Instance = AdapterInstance<"codex">;
type Session = AdapterSession<"codex", CodexSessionHandle>;
export async function stopBoundRoot(session: CodexSessionHandle, attempt: AttemptId, root: string) {
  if (session.state?.root !== root || session.state.attemptId !== attempt || session.state.ended)
    throw Error("Stop target changed");
  await session.rpc.request("turn/interrupt", { threadId: session.nativeSessionId, turnId: root });
}
export async function compactionLimits(rpc: CodexConnection, cwd: string) {
  try {
    const config = object(object(await rpc.request("config/read", { cwd }, 5000)).config);
    const count = (raw: unknown) =>
      typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0 ? raw : null;
    const scope = config.model_auto_compact_token_limit_scope;
    return {
      contextWindow: count(config.model_context_window),
      limit: count(config.model_auto_compact_token_limit),
      scope: typeof scope === "string" ? scope : null,
    };
  } catch {
    return undefined;
  }
}
export function createCodexAdapter(
  instance: Instance,
  launch: Launch,
  probe: CodexProbe,
  previousEpoch = 0,
  now: () => number = Date.now,
): ProviderAdapter<"codex", CodexSessionHandle> {
  const logins = new CodexLogins(launch);
  let epoch = previousEpoch;
  const handles = new WeakMap<CodexSessionHandle, SessionSetup["model"]>();
  const setups = new WeakMap<CodexSessionHandle, SessionSetup>();
  const advertised = (method: string) => probe.nativeMethods?.includes(method) === true;
  const tools = probe.declaration.matrix.provideTools.kind === "native" ? codexDynamicTools : null;
  const matches = (i: AdapterInstance) =>
    i.family === instance.family && i.instanceId === instance.instanceId;
  const owns = (s: Session) =>
    matches(s) &&
    handles.has(s.handle) &&
    s.nativeSessionId === s.handle.nativeSessionId &&
    s.epoch === s.handle.epoch;
  async function invoke<C extends InstanceServiceCommand>(
    i: Instance,
    p: ActionPermit<"codex", NoInfer<C["capability"]>>,
    c: C,
  ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
  async function invoke<C extends AdapterCommand>(
    s: Session,
    p: ActionPermit<"codex", NoInfer<C["capability"]>>,
    c: C,
  ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
  async function invoke(
    target: Session | Instance,
    permit: ActionPermit<"codex", AdapterCapability>,
    cmd: AdapterCommand,
  ): Promise<AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>> {
    if (
      !matches(target) ||
      !matches(permit) ||
      permit.capabilityVersion !== probe.declaration.version ||
      permit.capability !== cmd.capability
    )
      return denied("invalidCapabilitySnapshot");
    if (
      cmd.capability === "generateText" ||
      probe.declaration.matrix[cmd.capability].kind === "unsupported"
    )
      return denied("unsupported");
    if (!("handle" in target)) {
      if (cmd.kind !== "service") return denied("unsupported");
      if (cmd.request.kind === "discover") {
        if (cmd.request.instance.instanceId !== instance.instanceId)
          return denied("invalidCapabilitySnapshot");
        const page = await discoverCodexHistory(launch, probe, cmd.request, now);
        return page.kind === "ok" ? ok({ kind: "service", result: page.value }) : page;
      }
      let rpc: CodexConnection | undefined;
      try {
        const request = cmd.request;
        if (cmd.capability === "reportQuota" && probe.quotaAccount) {
          try {
            return ok({
              kind: "service",
              result: await readCodexQuota(launch, probe.quotaAccount, cmd.request.signal),
            });
          } catch (error) {
            return error instanceof QuotaAccountChanged
              ? denied("invalidCapabilitySnapshot", "Quota account changed")
              : denied("invalidState", "Quota probe failed");
          }
        }

        if (request.kind === "login" || request.kind === "cancelLogin") {
          if (request.kind === "login" && request.flow.interaction === "nativeCli")
            return denied("unsupported");
          if (
            request.flow.instanceId !== instance.instanceId ||
            Number(request.flow.configVersion) !== permit.capabilityVersion
          )
            return denied("invalidCapabilitySnapshot");
          return ok({ kind: "service", result: await logins.invoke(request) });
        }
        if (request.kind === "listModels") {
          if (!request.verifiedAccount)
            return probe.models
              ? ok({ kind: "service", result: probe.models })
              : denied("invalidState");
          const accountPermit = request.verifiedAccount.authenticationPermit;
          if (
            !matches(accountPermit) ||
            accountPermit.capabilityVersion !== permit.capabilityVersion ||
            accountPermit.capability !== "checkAuthentication" ||
            probe.declaration.matrix.checkAuthentication.kind !== "native"
          )
            return denied("invalidCapabilitySnapshot");
        }
        if (request.kind !== "checkAuthentication" && request.kind !== "listModels")
          return denied("unsupported");
        const authorize =
          (request.kind === "checkAuthentication"
            ? request.authorize
            : request.verifiedAccount?.authorize) ?? (() => true);
        requireAccess(authorize);
        rpc = new CodexConnection(launch, now, authorize);
        await rpc.initialize();
        requireAccess(authorize);
        const auth = await checkAccount(rpc, now);
        requireAccess(authorize);
        if (request.kind === "checkAuthentication") return ok({ kind: "service", result: auth });
        if (
          !request.verifiedAccount ||
          auth.status.state !== "yes" ||
          auth.account !== request.verifiedAccount.expectedAccount
        )
          return denied("invalidState");
        const models = await listModels(rpc, now, () => requireAccess(authorize));
        requireAccess(authorize);
        return ok({ kind: "service", result: models });
      } catch {
        return denied("invalidState", "Instance service unavailable");
      } finally {
        await rpc?.close();
      }
    }
    if (cmd.kind === "forceStop") {
      const { handle } = target;
      if (
        !owns(target) ||
        handle.attemptId !== cmd.attemptId ||
        handle.state?.root !== cmd.root ||
        !handle.owner
      )
        return denied("invalidState");
      const action = handle.owner.force({
        process: cmd.process,
        binding: handle.binding,
        dispatchId: cmd.deliveryId,
      });
      return action ? ok({ kind: "forceStop", action }) : denied("invalidState");
    }
    if (!owns(target) || target.handle.closed) return denied("invalidState");
    const h = target.handle;
    if (cmd.capability === "reportCost" && cmd.request.scope === "session") {
      try {
        return ok({ kind: "service", result: await readSessionFee(h.rpc, h.nativeSessionId) });
      } catch {
        return denied("invalidState", "Session cost unavailable");
      }
    }
    if (cmd.kind === "service" && cmd.request.kind === "provideTools") {
      const bridge = codexToolBridge(cmd.request.tools);
      if (!bridge) return denied("invalidState", "Unusable tool configuration");
      h.tools?.close();
      h.tools = bridge;
      return ok({ kind: "service", result: { installed: cmd.request.tools.map((t) => t.name) } });
    }
    if (
      cmd.kind === "service" &&
      (cmd.request.kind === "changeModel" || cmd.request.kind === "setModelOptions")
    ) {
      const current = handles.get(h);
      if (!current || h.busy) return denied("invalidState", "The turn has already been sent");
      const next = selectedModel(
        probe.models,
        cmd.request.kind === "changeModel"
          ? cmd.request.model
          : { id: current.id, options: cmd.request.options },
      );
      if (!next) return denied("unsupported", "The catalog does not offer this selection");
      handles.set(h, next);
      return ok({
        kind: "service",
        result:
          cmd.request.kind === "changeModel"
            ? { model: cmd.request.model, effectiveAt: "nextTurn" }
            : { options: cmd.request.options, effectiveAt: "nextTurn" },
      });
    }
    if (cmd.kind === "service" && cmd.request.kind === "compact")
      return h.compact(cmd.deliveryId, cmd.request.threadId, cmd.request.instructions);
    if (cmd.kind === "setPermission") {
      const mode = v.safeParse(PermissionModeSchema, cmd.selected),
        ceiling = setups.get(h)?.permission.ceiling;
      if (!mode.success || !ceiling || modeRank[mode.output] > modeRank[ceiling])
        return denied("unsupported", "Mode is outside this session's ceiling");
      h.selectPermission(mode.output);
      return ok({ kind: "written", deliveryId: cmd.deliveryId });
    }
    if (cmd.kind === "nativeAction" && cmd.action === "fork") {
      if (!cmd.target || (h.state && !h.state.ended)) return denied("invalidState");
      const done = (result: "completed" | "failed") =>
        h.notice([
          {
            kind: "nativeActionCompleted",
            deliveryId: cmd.deliveryId,
            action: "fork",
            result,
            nativeRootTurnId: cmd.target,
          },
        ]);
      try {
        const child = await forkCodex(h, cmd.target, advertised("thread/turns/list"));
        done("completed");
        return ok({ kind: "nativeBinding", nativeSessionId: child });
      } catch (error) {
        if (!(error instanceof NativeError) || error.reason === "unsafeToRetry")
          return denied("unsafeToRetry", "Codex fork could not be confirmed");
        done("failed");
        return denied(error.reason, error.message);
      }
    }
    if (cmd.kind === "nativeAction" && cmd.action === "clear") {
      const setup = setups.get(h),
        model = handles.get(h);
      if (!cmd.threadId || !setup || !model || (h.state && !h.state.ended))
        return denied("invalidState", "Codex clear needs an idle session and its thread");
      try {
        const fresh = await openThread(
          h.rpc,
          launch.cwd,
          model,
          false,
          setup.permission.selected,
          null,
          probe.historyRoot,
          tools,
        );
        if (fresh.nativeSessionId === h.nativeSessionId)
          return denied("unsafeToRetry", "Codex returned the old thread");
        h.notice([
          {
            kind: "nativeActionCompleted",
            deliveryId: cmd.deliveryId,
            action: "clear",
            result: "completed",
            nativeSessionId: fresh.nativeSessionId,
          },
        ]);
        return ok({
          kind: "contextOperation",
          result: {
            action: "clear",
            threadId: cmd.threadId,
            deliveryId: cmd.deliveryId,
            state: {
              kind: "completed",
              completedAt: now(),
              nativeSessionId: fresh.nativeSessionId,
            },
          },
        });
      } catch (error) {
        return error instanceof NativeError
          ? denied(error.reason, error.message)
          : denied("unsafeToRetry", "Codex clear could not be confirmed");
      }
    }
    if (cmd.kind === "rewind") {
      const allowed = () => permit.stillAllowed?.() === true;
      if (!advertised("thread/revert"))
        return ok({
          kind: "rewind",
          outcome: await rewindCodex(h, cmd.roots, cmd.keep, cmd.inspectOnly, allowed),
        });
      try {
        const reverted = await revertCodex(
          h,
          cmd.roots,
          cmd.keep,
          cmd.inspectOnly,
          allowed,
          advertised("thread/turns/list"),
        );
        if (reverted.wrote && reverted.outcome === "succeeded")
          h.notice([
            {
              kind: "nativeActionCompleted",
              deliveryId: cmd.deliveryId,
              action: "rollback",
              result: "completed",
              nativeRootTurnId: reverted.boundary,
            },
          ]);
        return ok({ kind: "rewind", outcome: reverted.outcome });
      } catch (error) {
        return ok({
          kind: "rewind",
          outcome:
            error instanceof NativeError && error.reason !== "unsafeToRetry" ? "failed" : "unknown",
        });
      }
    }
    if (cmd.kind === "deliverAnswer")
      return h.callbacks.replyToNative(cmd, (id, body) => h.rpc.respond(id, body));
    if (cmd.kind === "nativeAction" && cmd.action === "readHistory" && cmd.target) {
      try {
        const ended = await h.lookup(cmd.target, cmd.deliveryId);
        return ok({ kind: "history", rows: ended ? [{ id: cmd.target, ended }] : [], next: null });
      } catch {
        return denied("invalidState", "Original Codex history unavailable");
      }
    }
    if (cmd.kind === "stop" || cmd.kind === "steer") {
      const state = h.state;
      if (!state || state.attemptId !== cmd.attemptId || state.ended || h.lost)
        return denied("invalidState");
      try {
        if (cmd.kind === "stop") await stopBoundRoot(h, cmd.attemptId, state.root);
        else {
          if (cmd.mode === "queueNext")
            return denied(
              "unsupported",
              "The environment queues the next input and starts it as a new Codex turn",
            );
          if (cmd.mode !== "insertCurrent" || cmd.input.references.length)
            return denied("unsupported");
          const attached = probe.declaration.matrix.steerCurrentWithAttachments.kind === "native";
          const input = await codexInput(cmd.input, cmd.carriers, {
            image: attached && h.accepts.image,
            file: attached && h.accepts.file,
          });
          if (!input)
            return denied("unsupported", "An attachment cannot be sent as it was uploaded");
          const reply = object(
            await h.rpc.request("turn/steer", {
              threadId: h.nativeSessionId,
              expectedTurnId: state.root,
              input,
            }),
          );
          if (reply.turnId !== state.root)
            return {
              kind: "rejected",
              reason: "unsafeToRetry",
              message: "Unmatched Codex steer response",
            };
        }
        return ok({ kind: "written", deliveryId: cmd.deliveryId });
      } catch (error) {
        return {
          kind: "rejected",
          reason: error instanceof NativeError ? error.reason : "unsafeToRetry",
          message: null,
        };
      }
    }
    const model = handles.get(target.handle);
    if (cmd.kind !== "deliverInput" || !model) return denied("unsupported");
    return target.handle.deliver(cmd, model);
  }
  return {
    async capabilities(i) {
      return matches(i) ? ok(probe.declaration) : denied("invalidState");
    },
    invoke,
    async open({ instance: i, attemptId, resume, setup }) {
      if (
        !matches(i) ||
        (resume !== null &&
          probe.declaration.matrix.resumeSessionAfterProcessExit.kind !== "native") ||
        !probe.declaration.permission.modes.includes(setup.permission.selected) ||
        setup.workingDirectory !== launch.cwd ||
        setup.additionalDirectories.length ||
        Object.values(probe.declaration.readiness).some((l) => l.state !== "yes") ||
        Date.now() >= probe.retryAt
      )
        return denied("unsupported");
      const model = selectedModel(probe.models, setup.model);
      if (!model) return denied("unsupported");
      let rpc: CodexConnection | undefined;
      try {
        rpc = new CodexConnection(launch);
        const owner = new OwnedChild(rpc.child, epoch + 1, now);
        if ((await rpc.initialize(tools !== null)) !== probe.nativeHome)
          throw new NativeError("invalidState", "Codex history location changed");
        const account = object(await rpc.request("account/read", { refreshToken: false }));
        if (
          accountFingerprint(account) !== probe.accountContext ||
          (probe.quotaAccount && verifiedQuotaAccount(account) !== probe.quotaAccount)
        )
          throw new NativeError("invalidState", "Codex account changed");
        const { nativeSessionId, policy, history } = await openThread(
          rpc,
          launch.cwd,
          model,
          false,
          setup.permission.selected,
          resume,
          probe.historyRoot,
          tools,
        );
        const handle = new CodexSessionHandle(
          rpc,
          i,
          nativeSessionId,
          ++epoch,
          attemptId,
          Object.values(launch.env),
          policy,
          probe.declaration.matrix,
          probe.quotaAccount,
          history,
          setup.permission.selected,
          model.id,
        );
        handle.accepts = {
          image: probe.declaration.matrix.submitImageInput.kind !== "unsupported",
          file: probe.declaration.matrix.submitFileInput.kind !== "unsupported",
        };
        handle.fresh = resume === null;
        handle.sessionFees =
          probe.declaration.matrix.reportCost.kind === "native" && probe.quotaAccount != null;
        if (advertised("config/read")) handle.limits = await compactionLimits(rpc, launch.cwd);
        handle.owner = owner;
        owner.bind(handle.binding);
        handles.set(handle, model);
        setups.set(handle, setup);
        return ok({ ...i, epoch, nativeSessionId, handle });
      } catch (error) {
        await rpc?.close();
        return error instanceof NativeError
          ? { kind: "rejected", reason: error.reason, message: error.message }
          : denied("invalidState", "Codex session could not be opened");
      }
    },
    events(s, after) {
      if (!owns(s)) throw new Error("Foreign Codex session");
      return s.handle.stream(after);
    },
    async close(s) {
      if (!owns(s)) return denied("invalidState");
      if (s.handle.closed) return denied("alreadyClosed");
      await s.handle.close();
      return ok(undefined);
    },
  };
}
