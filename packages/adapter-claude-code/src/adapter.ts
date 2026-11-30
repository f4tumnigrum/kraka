import { traceClaudeChild } from "./child-timing";
import * as v from "valibot";
import {
  CapabilityMatrixSchema,
  InstancePermissionSchema,
  NativeSessionIdSchema,
  type CapabilityId,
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
  InstanceServiceResult,
  InvocationResult,
  ProviderAdapter,
  SessionInvocationResult,
} from "@kraka/environment";
import { ClaudeCodeSessionHandle, within } from "./session";
import { sameBinding, ok, rejected } from "./approvals";
import { claudeHistoryUnscoped, discoverClaudeHistory } from "./history";
import sdk from "../node_modules/@anthropic-ai/claude-agent-sdk/package.json";
export { ClaudeCodeSessionHandle } from "./session";
export type ClaudeCodeAdapterFactory = () => ProviderAdapter<
  "claude-code",
  ClaudeCodeSessionHandle
>;
type Instance = AdapterInstance<"claude-code">;
type Session = AdapterSession<"claude-code", ClaudeCodeSessionHandle>;
export type ClaudeLaunch = {
  executable: string;
  instanceId?: ExecutorInstanceId;
  previousEpoch?: number;
  verifiedCli?: { executable: string; version: string };
  capabilityVersion?: number;
  environment?: Readonly<Record<string, string>>;
  /** Slash commands the CLI listed when this instance was last initialized. */
  commands?: readonly string[];
};
const native = { kind: "native" } as const;
const no = (reason: string) => ({ kind: "unsupported", reason }) as const;
const liveInput = "Input during a running round is not delivered by this integration";
/** Every row is native only for what this package drives and can prove. Each other row names its reason. */
export function claudeCapabilityMatrix(scoped: boolean, commands: readonly string[] | null) {
  const saved = scoped ? native : no(claudeHistoryUnscoped);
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
    submitImageInput: no("This CLI did not advertise image input"),
    submitFileInput: no("This CLI did not advertise file input"),
    streamResponse: native,
    exposeReasoning: no("Visible reasoning summaries are not requested from this CLI"),
    reportToolActivity: native,
    reportRoundEnd: native,
    reportFileChanges: native,
    updatePlan: no("Task-list tool results are not translated into a plan"),
    stopRound: native,
    steerCurrentRound: no(liveInput),
    queueNextInput: no("Queued input stays in the environment until the round ends"),
    steerCurrentWithAttachments: no(liveInput),
    requestCommandApproval: native,
    requestFileApproval: native,
    askStructuredQuestion: no("No structured question handler is installed for this query"),
    answerApprovalChoices: native,
    answerAfterDisconnect: no("A closed local query cancels its pending requests"),
    selectPermissionMode: native,
    changePermissionDuringRun: no("The permission mode is fixed when the query opens"),
    declareSandboxEnforcement: no(
      "The optional Bash sandbox is not configured by this integration",
    ),
    forkAtRound: saved,
    rollbackRounds: saved,
    compactContext: slash("compact"),
    clearSession: slash("clear"),
    readHistory: saved,
    reportChildWork: native,
    isolateAccounts: scoped
      ? native
      : no("This instance has no configuration directory of its own"),
    checkAuthentication: no("Account status is read only when the instance is probed"),
    startLogin: no("An open non-interactive query cannot run the terminal login"),
    listModels: no("Models are read only when the instance is probed"),
    changeModel: no("The model is fixed when the query opens"),
    setModelOptions: no("Model options are not accepted by this integration"),
    reportTokenUsage: no("Result usage counters are not translated"),
    reportQuota: no("This account reports no subscription usage window"),
    reportCost: no("Result cost estimates are not translated"),
    classifyErrors: no("Native error causes are reported without a classification"),
    declareTransport: native,
    negotiateProtocol: native,
    declareTerms: no("Account terms are not read from the CLI"),
    provideTools: native,
    configureWorkspace: native,
    configureEnvironment: native,
  } satisfies Readonly<Record<CapabilityId, CapabilitySupport>>;
}
function capabilities(
  version: number,
  scopedHistory = false,
  commands: readonly string[] | null = null,
): CapabilityDeclaration<"claude-code"> {
  const unknown = { state: "unknown", verifiedAt: null } as const;
  const steer = { support: no(liveInput), readReceipt: "no", accepts: [] } as const;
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
    matrix: v.parse(CapabilityMatrixSchema, claudeCapabilityMatrix(scopedHistory, commands)),
    input: { ...none, receipt: "proof" },
    answer: none,
    steering: { queueNext: steer, insertCurrent: steer, restartCurrent: steer },
    requests: {
      approval: { afterSessionLoss: "liveOnly" },
      question: { afterSessionLoss: "notResumable" },
    },
    permission: {
      modes: ["ask", "edits", "open"],
      enforcement: "native",
      changeEffective: "restart",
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
  trace?.spawn(child.pid);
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
export function createClaudeCodeAdapter(
  launch?: ClaudeLaunch,
): ProviderAdapter<"claude-code", ClaudeCodeSessionHandle> {
  const owned = new WeakSet<ClaudeCodeSessionHandle>();
  const epochs = new Map<ExecutorInstanceId, number>();
  const version = launch?.capabilityVersion ?? 1;
  const scoped = !!launch?.environment?.CLAUDE_CONFIG_DIR;
  const declared = () => claudeCapabilityMatrix(scoped, launch?.commands ?? null);
  const valid = (i: Instance) => !launch?.instanceId || launch.instanceId === i.instanceId;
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
    if (!("handle" in target) || cmd.capability === "generateText") return rejected("unsupported");
    const support = declared()[cmd.capability];
    if (support.kind === "unsupported") return rejected("unsupported", support.reason);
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
        // Paged history is read through the instance. A rollback names its rounds through rewind.
        return rejected("unsupported");
      case "service":
        if (cmd.capability === "compactContext") return h.compact(cmd);
        if (cmd.capability === "stopRound") return h.stopChild(cmd);
        if (cmd.capability === "provideTools") return h.provideTools(cmd);
        return rejected("unsupported");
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
        ? ok(capabilities(version, scoped, launch?.commands ?? null))
        : rejected("notFound");
    },
    async open({ instance, setup, attemptId, resume }) {
      if (instance.family !== "claude-code") return rejected("wrongFamily");
      if (!valid(instance)) return rejected("notFound");
      if (
        !v.safeParse(InstancePermissionSchema, setup.permission).success ||
        Object.keys(setup.model.options).length
      )
        return rejected("unsupported");
      // A saved conversation is found only under this instance's own account directory.
      if (resume && !scoped) return rejected("unsupported", claudeHistoryUnscoped);
      setup = { ...setup, environment: { ...setup.environment, ...launch?.environment } };
      const executable = Bun.which(launch?.executable ?? "claude", {
        cwd: setup.workingDirectory,
        PATH: setup.environment.PATH ?? process.env.PATH ?? "",
      });
      if (!executable) return rejected("notFound", "Claude executable unavailable");
      const cliVersion =
        launch?.verifiedCli?.executable === executable
          ? launch.verifiedCli.version
          : await claudeCliVersion(executable, setup.workingDirectory, setup.environment).catch(
              () => null,
            );
      if (!cliVersion) return rejected("unsupported", "Claude executable version unavailable");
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
    async close(s) {
      if (!owned.has(s.handle) || !sameBinding(s, s.handle.binding)) return rejected("notFound");
      await s.handle.close();
      return ok(undefined);
    },
  };
}
