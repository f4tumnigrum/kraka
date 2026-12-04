import { traceClaudeChild } from "./child-timing";
import { realpathSync } from "node:fs";
import * as v from "valibot";
import {
  AttemptIdSchema,
  canonicalJson,
  CapabilityMatrixSchema,
  InstancePermissionSchema,
  NativeSessionIdSchema,
  type CapabilityId,
  type NativeSessionId,
  type CapabilitySupport,
  type ExecutorInstanceId,
} from "@kraka/protocol";
import type {
  ActionPermit,
  AdapterCapability,
  AdapterCommand,
  AdapterCallResult,
  AdapterInstance,
  AdapterSession,
  CapabilityDeclaration,
  InstanceServiceCommand,
  OpenSessionInput,
  InstanceServiceResult,
  InvocationResult,
  ProviderAdapter,
  SessionInvocationResult,
} from "@kraka/environment";
import { ClaudeCodeSessionHandle, within } from "./session";
import { sameBinding, ok, rejected } from "./approvals";
import { claudeHistoryUnscoped, discoverClaudeHistory } from "./history";
import { claudeAuthentication, claudeModels, claudeQuota } from "./instance-services";
import type { SparePool } from "./spare-pool";
import sdk from "../node_modules/@anthropic-ai/claude-agent-sdk/package.json";
export { ClaudeCodeSessionHandle } from "./session";
type Instance = AdapterInstance<"claude-code">;
type Session = AdapterSession<"claude-code", ClaudeCodeSessionHandle>;
type Setup = OpenSessionInput<"claude-code">["setup"];
export type ClaudeLaunch = {
  executable: string;
  instanceId?: ExecutorInstanceId;
  previousEpoch?: number;
  verifiedCli?: { executable: string; version: string };
  capabilityVersion?: number;
  environment?: Readonly<Record<string, string>>;
  commands?: readonly string[];
  workingDirectory?: string;
  model?: string | null;
  spares?: SparePool<ClaudeCodeSessionHandle>;
};
function spareKey(
  instance: Instance,
  executable: string,
  setup: Setup,
  resume: NativeSessionId | null,
) {
  try {
    return canonicalJson({
      instanceId: instance.instanceId,
      executable,
      cwd: realpathSync.native(setup.workingDirectory),
      additionalDirectories: setup.additionalDirectories,
      environment: setup.environment,
      model: setup.model,
      permission: setup.permission,
      resume,
    });
  } catch {
    return null;
  }
}
const native = { kind: "native" } as const;
const no = (reason: string) => ({ kind: "unsupported", reason }) as const;
export function claudeCapabilityMatrix(
  scoped: boolean,
  commands: readonly string[] | null,
  placed = true,
) {
  const saved = scoped ? native : no(claudeHistoryUnscoped);
  const located = placed ? native : no("No directory is known in which to start this CLI");
  const slash = (name: string) =>
    !scoped
      ? no(claudeHistoryUnscoped)
      : commands === null
        ? no("The CLI has not listed its commands for this instance")
        : commands.includes(name)
          ? native
          : no("This CLI did not advertise /" + name);
  return {
    startSession: native,
    resumeSessionAfterProcessExit: saved,
    resumeSessionAfterHostRestart: scoped
      ? {
          kind: "substitute",
          reason:
            "A new CLI process resumes the saved conversation by its ID. The earlier process, its running commands and its pending approvals are not taken over.",
        }
      : no(claudeHistoryUnscoped),
    submitTextInput: native,
    submitImageInput: native,
    submitFileInput: native,
    streamResponse: native,
    exposeReasoning: native,
    reportToolActivity: native,
    reportRoundEnd: native,
    reportFileChanges: native,
    updatePlan: native,
    stopRound: native,
    steerCurrentRound: native,
    queueNextInput: native,
    steerCurrentWithAttachments: native,
    requestCommandApproval: native,
    requestFileApproval: native,
    askStructuredQuestion: native,
    answerApprovalChoices: native,
    answerAfterDisconnect: native,
    selectPermissionMode: native,
    changePermissionDuringRun: native,
    declareSandboxEnforcement: native,
    forkAtRound: saved,
    rollbackRounds: saved,
    compactContext: slash("compact"),
    clearSession: slash("clear"),
    readHistory: saved,
    reportChildWork: native,
    isolateAccounts: scoped
      ? native
      : no("This instance has no configuration directory of its own"),
    checkAuthentication: located,
    startLogin: no(
      "The CLI's own login runs in a terminal with the end user. No sample of that flow exists to verify one against",
    ),
    listModels: located,
    changeModel: native,
    setModelOptions: native,
    reportTokenUsage: native,
    reportQuota: located,
    reportCost: native,
    classifyErrors: native,
    declareTransport: native,
    negotiateProtocol: native,
    declareTerms: no("The capability snapshot has no field that carries account terms"),
    provideTools: native,
    configureWorkspace: native,
    configureEnvironment: native,
  } satisfies Readonly<Record<CapabilityId, CapabilitySupport>>;
}
function capabilities(
  version: number,
  scopedHistory = false,
  commands: readonly string[] | null = null,
  placed = true,
): CapabilityDeclaration<"claude-code"> {
  const unknown = { state: "unknown", verifiedAt: null } as const;
  const kinds = ["text", "image", "file"] as const;
  const steer = { support: native, readReceipt: "yes", accepts: kinds } as const;
  const restart = {
    support: no("An interrupting message cannot promise that the round restarts"),
    readReceipt: "no",
    accepts: [],
  } as const;
  const none = { receipt: "none", deduplicate: "none", query: "none" } as const;
  return {
    family: "claude-code",
    version,
    checkedAt: Date.now(),
    readiness: {
      configured: unknown,
      installed: unknown,
      authenticated: unknown,
      model: unknown,
      operation: unknown,
    },
    matrix: v.parse(
      CapabilityMatrixSchema,
      claudeCapabilityMatrix(scopedHistory, commands, placed),
    ),
    input: { ...none, receipt: "proof" },
    answer: none,
    steering: { queueNext: steer, insertCurrent: steer, restartCurrent: restart },
    requests: {
      approval: { afterSessionLoss: "liveOnly" },
      question: { afterSessionLoss: "notResumable" },
    },
    permission: {
      modes: ["ask", "edits", "open"],
      enforcement: "native",
      changeEffective: "nextTool",
    },
    endReasons: ["completed", "stopped", "failed", "unknown"],
    childWork: "nativeTaskAndWorkflow",
  };
}
export async function claudeCliVersion(
  executable: string,
  cwd: string,
  env: Readonly<Record<string, string>>,
) {
  const trace = traceClaudeChild(executable, "version");
  const child = Bun.spawn([executable, "--version"], {
    cwd,
    env: { ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: trace ? "pipe" : "ignore",
  });
  trace?.spawned(child.pid);
  const errors = (async () => {
    if (trace && child.stderr)
      for await (const chunk of child.stderr) trace.stderr(child.pid, chunk);
  })();
  try {
    const [code, output] = await within(
      Promise.all([child.exited, new Response(child.stdout).text()]),
      10000,
    );
    return code === 0 ? (/^(\d+\.\d+\.\d+)(?:\s|$)/.exec(output.trim())?.[1] ?? null) : null;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await child.exited;
    await errors;
    trace?.exit(child.pid, child.exitCode, child.signalCode);
  }
}
export function createClaudeCodeAdapter(launch?: ClaudeLaunch): ProviderAdapter<
  "claude-code",
  ClaudeCodeSessionHandle
> & {
  warm(instance: Instance, setup: Setup): Promise<void>;
} {
  const owned = new WeakSet<ClaudeCodeSessionHandle>();
  const epochs = new Map<ExecutorInstanceId, number>();
  const version = launch?.capabilityVersion ?? 1;
  const scoped = !!launch?.environment?.CLAUDE_CONFIG_DIR;
  const placed = !!launch?.workingDirectory;
  const declared = () => claudeCapabilityMatrix(scoped, launch?.commands ?? null, placed);
  const site = () => {
    const cwd = launch?.workingDirectory;
    const executable =
      cwd &&
      Bun.which(launch?.executable ?? "claude", {
        cwd,
        PATH: launch?.environment?.PATH ?? process.env.PATH ?? "",
      });
    return cwd && executable ? { cwd, executable, environment: launch?.environment ?? {} } : null;
  };
  const valid = (i: Instance) => !launch?.instanceId || launch.instanceId === i.instanceId;
  const acceptable = (setup: Setup) =>
    v.safeParse(InstancePermissionSchema, setup.permission).success &&
    !Object.entries(setup.model.options).some(
      ([name, value]) => name !== "effort" || typeof value !== "string",
    );
  const merged = (setup: Setup) => {
    const environment = { ...setup.environment, ...launch?.environment };
    const executable = Bun.which(launch?.executable ?? "claude", {
      cwd: setup.workingDirectory,
      PATH: environment.PATH ?? process.env.PATH ?? "",
    });
    return { setup: { ...setup, environment }, executable };
  };
  const verified = (executable: string) =>
    launch?.verifiedCli?.executable === executable ? launch.verifiedCli.version : null;
  const spare = (
    instance: Instance,
    setup: Setup,
    executable: string,
    resume: NativeSessionId | null,
    cliVersion: string | null,
  ) => {
    const handle = new ClaudeCodeSessionHandle(
      {
        ...instance,
        epoch: 0,
        nativeSessionId: resume ?? v.parse(NativeSessionIdSchema, crypto.randomUUID()),
      },
      v.parse(AttemptIdSchema, crypto.randomUUID()),
      setup,
      executable,
      sdk.version,
      cliVersion,
      resume !== null,
    );
    handle.start();
    return handle;
  };
  async function invoke<C extends InstanceServiceCommand>(
    i: Instance,
    p: ActionPermit<"claude-code", NoInfer<C["capability"]>>,
    c: C,
  ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
  async function invoke<C extends AdapterCommand>(
    s: Session,
    p: ActionPermit<"claude-code", NoInfer<C["capability"]>>,
    c: C,
  ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
  async function invoke(
    target: Instance | Session,
    permit: ActionPermit<"claude-code", AdapterCapability>,
    cmd: AdapterCommand,
  ): Promise<AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>> {
    if (target.family !== "claude-code" || permit.family !== target.family)
      return rejected("wrongFamily");
    if (!valid(target) || target.instanceId !== permit.instanceId) return rejected("notFound");
    if ("handle" in target) {
      if (!owned.has(target.handle) || !sameBinding(target, target.handle.binding))
        return rejected("notFound");
      if (target.handle.closed) return rejected("alreadyClosed");
    }
    if (
      !Number.isSafeInteger(permit.capabilityVersion) ||
      !permit.support ||
      !["native", "substitute"].includes(permit.support.kind)
    )
      return rejected("invalidCapabilitySnapshot");
    if (permit.capabilityVersion !== version || permit.capability !== cmd.capability)
      return rejected("invalidState");
    if (!("handle" in target) && cmd.kind === "service" && cmd.request.kind === "discover") {
      const page = await discoverClaudeHistory(launch?.environment ?? {}, cmd.request);
      return page.kind === "ok" ? ok({ kind: "service", result: page.value }) : page;
    }
    if (cmd.capability === "generateText") return rejected("unsupported");
    const support = declared()[cmd.capability];
    if (support.kind === "unsupported") return rejected("unsupported", support.reason);
    if (!("handle" in target)) {
      const at = site();
      if (cmd.kind !== "service" || !at) return rejected("unsupported");
      if (cmd.request.kind === "checkAuthentication")
        return claudeAuthentication(at, cmd.request.authorize);
      if (cmd.request.kind === "listModels")
        return claudeModels(at, launch?.model ?? null, cmd.request.verifiedAccount);
      if (cmd.request.kind === "quota") return claudeQuota(at);
      return rejected("unsupported");
    }
    if (permit.stillAllowed && !permit.stillAllowed()) return rejected("invalidState");
    const h = target.handle;
    switch (cmd.kind) {
      case "deliverInput":
        return h.deliver(cmd);
      case "stop":
        return h.stop(cmd);
      case "rewind":
        return h.rewind(cmd);
      case "nativeAction":
        if (cmd.action === "clear") return h.clear(cmd);
        if (cmd.action === "fork") return h.fork(cmd);
        return rejected("unsupported");
      case "service":
        if (cmd.capability === "compactContext") return h.compact(cmd);
        if (cmd.capability === "stopRound") return h.stopChild(cmd);
        if (cmd.capability === "provideTools") return h.provideTools(cmd);
        if (cmd.capability === "changeModel") return h.changeModel(cmd);
        if (cmd.capability === "setModelOptions") return h.setModelOptions(cmd);
        if (cmd.capability === "reportTokenUsage") return h.usage(cmd.request.scope);
        if (cmd.capability === "reportCost") return h.cost(cmd.request.scope);
        return rejected("unsupported");
      case "steer":
        return h.steer(cmd);
      case "setPermission":
        return h.setPermission(cmd);
      case "deliverAnswer": {
        if (
          !cmd.reply ||
          cmd.answer.content.kind !== "message" ||
          cmd.answer.deliveryId !== cmd.deliveryId ||
          cmd.answer.attemptId !== cmd.attemptId
        )
          return rejected("invalidState");
        const toolUseId = h.approvals.toolForAnswer(cmd.requestId, cmd.deliveryId);
        if (!toolUseId) return rejected("requestExpired");
        return h.resolveTool({
          binding: h.binding,
          requestId: cmd.requestId,
          toolUseId,
          deliveryId: cmd.deliveryId,
          answer: cmd.reply,
        });
      }
      default:
        return rejected("unsupported");
    }
  }
  return {
    invoke,
    async capabilities(i) {
      if (i.family !== "claude-code") return rejected("wrongFamily");
      return valid(i)
        ? ok(capabilities(version, scoped, launch?.commands ?? null, placed))
        : rejected("notFound");
    },
    async warm(instance, requested) {
      const pool = launch?.spares;
      if (
        !pool ||
        instance.family !== "claude-code" ||
        !valid(instance) ||
        requested.purpose ||
        !acceptable(requested)
      )
        return;
      const { setup, executable } = merged(requested);
      const key = executable && spareKey(instance, executable, setup, null);
      if (!executable || !key) return;
      await pool.warmFresh(key, () =>
        spare(instance, setup, executable, null, verified(executable)),
      );
    },
    async open({ instance, setup: requested, attemptId, resume }) {
      if (instance.family !== "claude-code") return rejected("wrongFamily");
      if (!valid(instance)) return rejected("notFound");
      if (!acceptable(requested)) return rejected("unsupported");
      if (resume && !scoped) return rejected("unsupported", claudeHistoryUnscoped);
      const { setup, executable } = merged(requested);
      if (!executable) return rejected("notFound", "Claude executable unavailable");
      const pool = launch?.spares;
      const key = pool && !setup.purpose ? spareKey(instance, executable, setup, resume) : null;
      const waiting = pool && key ? pool.take(key, resume) : null;
      if (waiting) {
        const epoch = (epochs.get(instance.instanceId) ?? launch?.previousEpoch ?? 0) + 1;
        const binding = { ...instance, epoch, nativeSessionId: waiting.binding.nativeSessionId };
        if (waiting.adopt(binding, attemptId)) {
          epochs.set(instance.instanceId, epoch);
          owned.add(waiting);
          return ok({ ...binding, handle: waiting });
        }
        await waiting.close();
      }
      if (pool && resume) await pool.drop(resume);
      const cliVersion =
        verified(executable) ??
        (await claudeCliVersion(executable, setup.workingDirectory, setup.environment).catch(
          () => null,
        ));
      const epoch = (epochs.get(instance.instanceId) ?? launch?.previousEpoch ?? 0) + 1;
      const binding = {
        ...instance,
        epoch,
        nativeSessionId: resume ?? v.parse(NativeSessionIdSchema, crypto.randomUUID()),
      };
      epochs.set(instance.instanceId, epoch);
      const handle = new ClaudeCodeSessionHandle(
        binding,
        attemptId,
        setup,
        executable,
        sdk.version,
        cliVersion,
        resume !== null,
      );
      owned.add(handle);
      handle.start();
      return ok({ ...binding, handle });
    },
    events(s, after) {
      if (!owned.has(s.handle) || !sameBinding(s, s.handle.binding))
        throw Error("Foreign Claude session");
      return s.handle.events(after);
    },
    async close(s, reason) {
      if (!owned.has(s.handle) || !sameBinding(s, s.handle.binding)) return rejected("notFound");
      const handle = s.handle,
        pool = launch?.spares;
      const follow =
        pool && scoped && reason === "finished" && handle.followable()
          ? {
              setup: handle.sessionSetup,
              resume: handle.binding.nativeSessionId,
              cliVersion: handle.cliVersion,
            }
          : null;
      await handle.close();
      const instance = { family: s.family, instanceId: s.instanceId };
      const key = follow && spareKey(instance, handle.executable, follow.setup, follow.resume);
      if (pool && follow && key)
        void pool.warmResumed(key, follow.resume, () =>
          spare(instance, follow.setup, handle.executable, follow.resume, follow.cliVersion),
        );
      return ok(undefined);
    },
  };
}
