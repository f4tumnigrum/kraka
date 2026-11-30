import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, isAbsolute, sep } from "node:path";
import * as v from "valibot";
import {
  CAPABILITY_IDS,
  CodexEffectivePolicySchema,
  canonicalJson,
  CapabilityMatrixSchema,
  NativeSessionIdSchema,
  type CapabilityId,
  type NativeSessionId,
  type PermissionMode,
  type ExecutorRefreshed,
} from "@kraka/protocol";
import type { CapabilityDeclaration, ExecutorRegistration, SessionSetup } from "@kraka/environment";
import { verifiedQuotaAccount } from "./account-usage";
import { CodexConnection, type Launch } from "./stdio";
import { NativeError, object } from "./native";

type Catalog = NonNullable<ExecutorRefreshed["models"]>;
export type CodexProbe = {
  declaration: CapabilityDeclaration<"codex">;
  accountContext: string | null;
  quotaAccount?: string | null;
  authenticationReason: string | null;
  attemptedAt: number;
  nativeHome: string | null;
  historyRoot: string | null;
  models: Catalog | null;
  binaryVersion: string | null;
  compatibilityAdvisory: ExecutorRefreshed["compatibilityAdvisory"];
  versionAdvisory: string | null;
  retryAt: number;
  transient: boolean;
  /** Client requests this app-server lists in its own schema. Optional actions are sent only when listed. */
  nativeMethods?: readonly string[];
};
const missing = (method: string) => `This Codex version does not advertise ${method}`;
const later = "this adapter version";
/** Why each row is unavailable once the instance itself is ready. */
export const CODEX_UNAVAILABLE: Readonly<Record<CapabilityId, string>> = {
  startSession: "The basic turn protocol was not verified",
  resumeSessionAfterProcessExit: missing("thread/resume"),
  resumeSessionAfterHostRestart: missing("thread/resume"),
  submitTextInput: "The basic turn protocol was not verified",
  submitImageInput: `Image carriers are not sent by ${later}`,
  submitFileInput: `File carriers are not sent by ${later}`,
  streamResponse: "The basic turn protocol was not verified",
  exposeReasoning: `Reasoning items are not translated by ${later}`,
  reportToolActivity: "The basic turn protocol was not verified",
  reportRoundEnd: "The basic turn protocol was not verified",
  reportFileChanges: `File changes are item patches, not verified disk state, in ${later}`,
  updatePlan: `turn/plan/updated is not translated by ${later}`,
  stopRound: missing("turn/interrupt"),
  steerCurrentRound: missing("turn/steer with text input"),
  queueNextInput: "Experimental thread/queue/add was not negotiated",
  steerCurrentWithAttachments: `Attachment carriers are not sent with turn/steer by ${later}`,
  requestCommandApproval: missing("item/commandExecution/requestApproval"),
  requestFileApproval: missing("item/fileChange/requestApproval"),
  askStructuredQuestion: missing("item/tool/requestUserInput"),
  answerApprovalChoices: "No approval or question callback is advertised",
  answerAfterDisconnect: "A callback cannot be answered after its app-server process exits",
  selectPermissionMode: "The basic turn protocol was not verified",
  changePermissionDuringRun:
    "Experimental turn/settings/update was not negotiated. A new mode applies at the next turn",
  declareSandboxEnforcement: "The basic turn protocol was not verified",
  forkAtRound: missing("thread/fork"),
  rollbackRounds: missing("thread/revert or thread/rollback"),
  compactContext: missing("thread/compact/start"),
  clearSession: "The basic turn protocol was not verified",
  readHistory: "Codex history could not be verified",
  reportChildWork: `Collaboration and sub-agent items are not translated by ${later}`,
  isolateAccounts: `Separate CODEX_HOME roots are not verified per account by ${later}`,
  checkAuthentication: missing("account/read"),
  startLogin: missing("account/login/start with its completion notice"),
  listModels: missing("model/list"),
  changeModel: "The model is submitted when the next turn opens. A live session cannot switch it",
  setModelOptions:
    "Model options are submitted when the next turn opens. A live session cannot change them",
  reportTokenUsage: missing("thread/tokenUsage/updated"),
  reportQuota: "No verified ChatGPT account with account/rateLimits/read",
  reportCost: "No verified ChatGPT account with account/usage/read",
  classifyErrors: `Error classes are not published as a separate row by ${later}`,
  declareTransport: "Codex app-server did not complete initialize",
  negotiateProtocol: "Codex app-server did not complete initialize",
  declareTerms: "Subscription terms are not verified for this account",
  provideTools: "Experimental dynamic tools were not negotiated",
  configureWorkspace: `Additional workspace roots are not submitted by ${later}`,
  configureEnvironment: `Instance variables are applied at spawn and not declared as a row by ${later}`,
};
const beforeReady: readonly CapabilityId[] = [
  "declareTransport",
  "negotiateProtocol",
  "checkAuthentication",
  "startLogin",
  "listModels",
  "declareTerms",
];
const basic: CapabilityId[] = [
  "startSession",
  "submitTextInput",
  "streamResponse",
  "reportToolActivity",
  "reportRoundEnd",
  "selectPermissionMode",
  "declareSandboxEnforcement",
];
function declaration(
  version: number,
  checkedAt: number,
  readiness: ExecutorRefreshed["readiness"],
  supported: Set<CapabilityId>,
  mode: PermissionMode,
): CapabilityDeclaration<"codex"> {
  const layers = ["configured", "installed", "authenticated", "model", "operation"] as const;
  const blocked = layers.find((layer) => readiness[layer].state !== "yes");
  // A row is judged on its own only after the checks it depends on have passed.
  const unavailable = (id: CapabilityId) =>
    ({
      kind: "unsupported",
      reason:
        blocked &&
        (!beforeReady.includes(id) || blocked === "configured" || blocked === "installed")
          ? `Not verified because the ${blocked} check has not passed`
          : CODEX_UNAVAILABLE[id],
    }) as const;
  const unsupported = unavailable("queueNextInput");
  const none = { receipt: "none", deduplicate: "none", query: "none" } as const;
  const steer = { support: unsupported, readReceipt: "no", accepts: [] } as const;
  const request = { afterSessionLoss: "notResumable" } as const;
  return {
    family: "codex",
    version,
    checkedAt,
    readiness,
    matrix: v.parse(
      CapabilityMatrixSchema,
      Object.fromEntries(
        CAPABILITY_IDS.map((id) => [id, supported.has(id) ? { kind: "native" } : unavailable(id)]),
      ),
    ),
    input: { ...none, receipt: "proof" },
    answer: none,
    steering: {
      queueNext: steer,
      insertCurrent: supported.has("steerCurrentRound")
        ? { support: { kind: "native" }, readReceipt: "no", accepts: ["text"] }
        : steer,
      restartCurrent: steer,
    },
    requests: { approval: request, question: { afterSessionLoss: "messageFallback" } },
    permission: {
      modes: supported.has("selectPermissionMode") ? [mode] : [],
      enforcement: supported.has("declareSandboxEnforcement") ? "native" : "unknown",
      changeEffective: "nextTurn",
    },
    endReasons: ["completed", "failed", "stopped", "unknown"],
    childWork: "unsupported",
  };
}
const pageSchema = v.object({
  nextCursor: v.nullable(v.string()),
  data: v.array(
    v.object({
      id: v.string(),
      model: v.string(),
      displayName: v.string(),
      isDefault: v.boolean(),
      supportedReasoningEfforts: v.array(v.object({ reasoningEffort: v.string() })),
      supportedServiceTiers: v.optional(
        v.array(v.union([v.string(), v.object({ id: v.string() })])),
      ),
      unavailableReason: v.optional(v.nullable(v.string())),
    }),
  ),
});
export async function listModels(
  rpc: CodexConnection,
  now = Date.now,
  beforePage = () => {},
): Promise<Catalog> {
  const models: Catalog["models"] = [],
    seen = new Set<string>();
  let cursor: string | null = null;
  do {
    beforePage();
    const page: v.InferOutput<typeof pageSchema> = v.parse(
      pageSchema,
      await rpc.request("model/list", { cursor, limit: 100 }),
    );
    for (const m of page.data) {
      const options: Catalog["models"][number]["options"] = {};
      if (m.supportedReasoningEfforts.length)
        options.effort = {
          kind: "enum",
          values: m.supportedReasoningEfforts.map((r) => r.reasoningEffort),
        };
      if (m.supportedServiceTiers?.length)
        options.serviceTier = {
          kind: "enum",
          values: m.supportedServiceTiers.map((t) => (typeof t === "string" ? t : t.id)),
        };
      models.push({
        id: m.id,
        slug: m.model,
        displayName: m.displayName,
        isDefault: m.isDefault,
        options,
        ...(m.unavailableReason ? { unavailableReason: m.unavailableReason } : {}),
      });
    }
    cursor = page.nextCursor;
    if (cursor !== null) {
      if (seen.has(cursor)) throw new Error("Repeated model cursor");
      seen.add(cursor);
    }
  } while (cursor !== null);
  return { checkedAt: now(), models };
}
export function selectedModel(models: Catalog | null, selection: SessionSetup["model"] | null) {
  const m = selection
    ? models?.models.find((m) => m.id === selection.id || m.slug === selection.id)
    : models?.models.find((m) => m.isDefault);
  if (!m || m.unavailableReason) return null;
  const options = selection?.options ?? {};
  for (const [key, value] of Object.entries(options)) {
    const o = m.options[key];
    if (
      !o ||
      (o.kind === "enum"
        ? typeof value !== "string" || !o.values.includes(value)
        : typeof value !== o.kind)
    )
      return null;
  }
  return { id: m.slug, options };
}
export async function openThread(
  rpc: CodexConnection,
  cwd: string,
  model: SessionSetup["model"],
  probe = false,
  mode: PermissionMode = "ask",
  resume: NativeSessionId | null = null,
  historyRoot: string | null = null,
) {
  const { effort, serviceTier } = model.options;
  const approvalPolicy =
    mode === "ask"
      ? "untrusted"
      : mode === "edits"
        ? "on-request"
        : {
            granular: {
              rules: false,
              sandbox_approval: false,
              skill_approval: false,
              request_permissions: false,
              mcp_elicitations: true,
            },
          };
  const config = {
    ...(effort ? { model_reasoning_effort: effort } : {}),
    ...(mode === "edits"
      ? {
          sandbox_workspace_write: {
            writable_roots: [cwd],
            network_access: false,
            exclude_slash_tmp: true,
            exclude_tmpdir_env_var: true,
          },
        }
      : {}),
  };
  const sandboxMode =
    mode === "ask" ? "read-only" : mode === "edits" ? "workspace-write" : "danger-full-access";
  const r = object(
    await rpc.request(resume ? "thread/resume" : "thread/start", {
      ...(resume ? { threadId: resume } : {}),
      cwd,
      model: model.id,
      approvalPolicy,
      approvalsReviewer: "user",
      sandbox: sandboxMode,
      ...(Object.keys(config).length ? { config } : {}),
      ...(serviceTier ? { serviceTier } : {}),
      ...(probe ? { ephemeral: true } : {}),
    }),
  );
  const thread = object(r.thread),
    sandbox = object(r.sandbox);
  if (!probe && historyRoot && thread.path != null) {
    if (typeof thread.path !== "string" || !isAbsolute(thread.path) || !isAbsolute(historyRoot))
      throw new NativeError("invalidState", "Invalid Codex history location");
    const path = relative(historyRoot, thread.path);
    if (path === ".." || path.startsWith(".." + sep) || isAbsolute(path))
      throw new NativeError("invalidState", "Codex history is outside the registered root");
  }
  if (resume && historyRoot && !thread.path)
    throw new NativeError("invalidState", "Missing Codex history location");
  if (
    r.cwd !== cwd ||
    r.model !== model.id ||
    !Bun.deepEquals(r.approvalPolicy, approvalPolicy) ||
    r.approvalsReviewer !== "user" ||
    (resume !== null && thread.id !== resume) ||
    (mode === "ask" && (sandbox.type !== "readOnly" || sandbox.networkAccess !== false)) ||
    (mode === "edits" &&
      (sandbox.type !== "workspaceWrite" ||
        sandbox.networkAccess !== false ||
        !Array.isArray(sandbox.writableRoots) ||
        sandbox.writableRoots.some((r) => r !== cwd))) ||
    (mode === "open" && sandbox.type !== "dangerFullAccess") ||
    (thread.cwd !== undefined && thread.cwd !== cwd) ||
    (thread.model != null && thread.model !== model.id) ||
    (effort !== undefined && r.reasoningEffort !== effort) ||
    (serviceTier !== undefined && r.serviceTier !== serviceTier)
  )
    throw new NativeError("unsupported", "Codex returned incompatible effective session settings");
  return {
    nativeSessionId: v.parse(NativeSessionIdSchema, thread.id),
    history:
      historyRoot && typeof thread.path === "string"
        ? { root: historyRoot, path: thread.path }
        : null,
    policy: v.parse(CodexEffectivePolicySchema, r),
  };
}
async function basicMethods(launch: Launch) {
  const dir = await mkdtemp(join(tmpdir(), "kraka-codex-schema-"));
  try {
    const child = Bun.spawn(
      [launch.executable, "app-server", "generate-json-schema", "--out", dir],
      {
        cwd: launch.cwd,
        env: launch.env,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        timeout: 10000,
      },
    );
    if ((await child.exited) !== 0) return false;
    async function methods(file: string) {
      const schema = object(JSON.parse(await readFile(join(dir, file), "utf8")));
      const names = new Set<string>();
      function resolveRef(raw: unknown): Record<string, unknown> {
        let node = object(raw);
        const seen = new Set<string>();
        while (
          typeof node.$ref === "string" &&
          node.$ref.startsWith("#/") &&
          !seen.has(node.$ref)
        ) {
          seen.add(node.$ref);
          let target: unknown = schema;
          for (const key of node.$ref.slice(2).split("/"))
            target = object(target)[key.replaceAll("~1", "/").replaceAll("~0", "~")];
          node = object(target);
        }
        return node;
      }
      function textInput(raw: unknown): boolean {
        if (!raw || typeof raw !== "object") return false;
        const n = resolveRef(raw);
        const choices = n.oneOf ?? n.anyOf ?? n.allOf;
        if (Array.isArray(choices)) return choices.some(textInput);
        if (!n.properties) return false;
        const props = object(n.properties);
        if (!props.type || !props.text) return false;
        const tag = resolveRef(props.type);
        return (
          (tag.const === "text" || (Array.isArray(tag.enum) && tag.enum.includes("text"))) &&
          resolveRef(props.text).type === "string"
        );
      }
      function supportsSteer(raw: unknown) {
        if (!raw || typeof raw !== "object") return false;
        const params = resolveRef(raw);
        if (!params.properties) return false;
        const p = object(params.properties);
        return (
          !!p.threadId && !!p.expectedTurnId && !!p.input && textInput(resolveRef(p.input).items)
        );
      }
      function visit(raw: unknown) {
        if (!raw || typeof raw !== "object") return;
        if (Array.isArray(raw)) {
          raw.forEach(visit);
          return;
        }
        const node = object(raw);
        if (node.properties && typeof node.properties === "object") {
          const method = object(node.properties).method;
          if (method && typeof method === "object") {
            const values = object(method);
            const methods = Array.isArray(values.enum) ? values.enum : [values.const];
            for (const value of methods)
              if (
                typeof value === "string" &&
                (value !== "turn/steer" || supportsSteer(object(node.properties).params))
              )
                names.add(value);
          }
        }
        Object.values(node).forEach(visit);
      }
      visit(schema);
      return names;
    }
    const [requests, notices] = await Promise.all([
      methods("ClientRequest.json"),
      methods("ServerNotification.json"),
    ]);
    const basic =
      ["thread/start", "turn/start", "thread/read"].every((m) => requests.has(m)) &&
      [
        "turn/started",
        "turn/completed",
        "item/started",
        "item/completed",
        "item/agentMessage/delta",
        "item/commandExecution/outputDelta",
      ].every((m) => notices.has(m));
    const server = (await Bun.file(join(dir, "ServerRequest.json")).exists())
      ? await methods("ServerRequest.json")
      : new Set<string>();
    return { basic, requests, server, notices };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
async function version(launch: Launch) {
  const p = Bun.spawn([launch.executable, "--version"], {
    cwd: launch.cwd,
    env: launch.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: 10000,
  });
  const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  return code === 0 ? (/\b(\d+\.\d+\.\d+)\b/.exec(out)?.[1] ?? null) : null;
}
export function accountFingerprint(result: Record<string, unknown>) {
  return new Bun.CryptoHasher("sha256").update(canonicalJson(result.account)).digest("hex");
}
export async function probeCodex(
  reg: ExecutorRegistration,
  launch: Launch,
  previous?: CodexProbe,
  now = Date.now,
  authorize = () => true,
  expectedAccount?: string,
  verifiedCatalog?: Catalog | null,
): Promise<CodexProbe> {
  const attemptedAt = now();
  let authenticationReason: string | null = null;
  const unknown = { state: "unknown", verifiedAt: null } as const;
  const verified = (state: "yes" | "no" | "unknown") => ({ state, verifiedAt: now() });
  const readiness: ExecutorRefreshed["readiness"] = {
    configured: verified(reg.enabled ? "yes" : "no"),
    installed: unknown,
    authenticated: unknown,
    model: unknown,
    operation: unknown,
  };
  let quotaAccount: string | null = null;
  let accountContext: string | null = null,
    nativeHome: string | null = null;
  let binaryVersion: string | null = null,
    models: Catalog | null = null,
    compatibilityAdvisory: CodexProbe["compatibilityAdvisory"] = null,
    versionAdvisory: string | null = null;
  let retryAt = now() + 300000;
  let transient = false;
  let nativeMethods: readonly string[] = [];
  const supported = new Set<CapabilityId>();
  const result = () => ({
    binaryVersion,
    accountContext,
    quotaAccount,
    attemptedAt,
    authenticationReason,
    nativeHome,
    historyRoot: reg.driver.historyRoot,
    models,
    compatibilityAdvisory,
    versionAdvisory,
    retryAt,
    transient,
    nativeMethods,
    declaration: declaration(
      Number(reg.version),
      now(),
      readiness,
      supported,
      reg.permission.selected,
    ),
  });
  if (!reg.enabled || !authorize()) return result();
  try {
    binaryVersion = await version(launch);
    if (authorize() && binaryVersion && Bun.semver.order(binaryVersion, "0.149.0") < 0)
      binaryVersion = await version(launch);
    readiness.installed = verified("yes");
  } catch {
    readiness.installed = verified("no");
    return result();
  }
  if (binaryVersion && Bun.semver.order(binaryVersion, "0.159.0") < 0)
    versionAdvisory = "Recommended Codex version is 0.159.0 or newer";
  if (binaryVersion && Bun.semver.order(binaryVersion, "0.149.0") < 0) {
    compatibilityAdvisory = "broken";
    readiness.operation = verified("no");
    return result();
  }
  if (binaryVersion && Bun.semver.order(binaryVersion, "0.156.0") < 0)
    compatibilityAdvisory = "unsupported";
  let rpc: CodexConnection | undefined;
  try {
    if (!authorize()) return result();
    rpc = new CodexConnection(launch, now, authorize);
    nativeHome = await rpc.initialize();
    supported.add("declareTransport");
    supported.add("negotiateProtocol");
    if (!authorize()) return result();
    const methods = await basicMethods(launch).catch(() => false as const);
    if (methods) nativeMethods = [...methods.requests].sort();
    if (
      methods &&
      methods.requests.has("account/login/start") &&
      methods.requests.has("account/login/cancel") &&
      methods.notices.has("account/login/completed") &&
      methods.requests.has("account/read")
    ) {
      supported.add("startLogin");
      supported.add("checkAuthentication");
      if (methods.requests.has("model/list")) supported.add("listModels");
    }
    const a = object(await rpc.request("account/read", { refreshToken: false }));
    if (!Object.hasOwn(a, "account")) throw new Error("Missing Codex account");
    if (a.account !== null && typeof object(a.account).type !== "string")
      throw new Error("Invalid Codex account");
    accountContext = accountFingerprint(a);
    quotaAccount = verifiedQuotaAccount(a);
    readiness.authenticated = verified(
      a.account === null ? (a.requiresOpenaiAuth === false ? "yes" : "no") : "yes",
    );
    supported.add("checkAuthentication");
    if (
      expectedAccount !== undefined &&
      (!a.account || object(a.account).email !== expectedAccount)
    ) {
      readiness.authenticated = verified("no");
      authenticationReason = "Unexpected account";
      return result();
    }
    if (readiness.authenticated.state !== "yes") return result();
    if (verifiedCatalog === null) throw Error("Model catalog unavailable");
    models = verifiedCatalog ?? (await listModels(rpc, now));
    supported.add("listModels");
    const model = selectedModel(models, reg.model);
    readiness.model = verified(model ? "yes" : "no");
    if (!model) return result();
    await openThread(rpc, launch.cwd, model, true, reg.permission.selected);
    if (!methods || !methods.basic) {
      readiness.operation = verified("no");
      return result();
    }
    readiness.operation = verified("yes");
    for (const id of basic) supported.add(id);
    supported.add("readHistory");
    if (quotaAccount && methods.requests.has("account/rateLimits/read"))
      supported.add("reportQuota");
    if (quotaAccount && methods.requests.has("account/usage/read")) supported.add("reportCost");
    if (methods.notices.has("thread/tokenUsage/updated")) supported.add("reportTokenUsage");
    if (methods.requests.has("thread/resume")) {
      supported.add("resumeSessionAfterProcessExit");
      supported.add("resumeSessionAfterHostRestart");
    }
    if (methods.requests.has("thread/rollback") || methods.requests.has("thread/revert"))
      supported.add("rollbackRounds");
    if (methods.requests.has("thread/fork")) supported.add("forkAtRound");
    if (methods.requests.has("thread/compact/start")) supported.add("compactContext");
    // A clear is the verified `thread/start` this probe has just exercised.
    supported.add("clearSession");
    if (methods.requests.has("turn/interrupt")) supported.add("stopRound");
    if (methods.requests.has("turn/steer")) supported.add("steerCurrentRound");
    for (const [method, id] of [
      ["item/commandExecution/requestApproval", "requestCommandApproval"],
      ["item/fileChange/requestApproval", "requestFileApproval"],
      ["item/tool/requestUserInput", "askStructuredQuestion"],
    ] as const)
      if (methods.server.has(method)) {
        supported.add(id);
        supported.add("answerApprovalChoices");
      }
  } catch (error) {
    if (rpc && readiness.authenticated.state === "unknown")
      authenticationReason = "Account probe inconclusive";
    if (!models && error instanceof NativeError && error.reason === "notAuthenticated") {
      authenticationReason = "Signed out";
      readiness.authenticated = verified("no");
      models = null;
    } else if (
      !models &&
      previous?.models &&
      (accountContext === null || previous.accountContext === accountContext) &&
      !previous.transient &&
      previous.declaration.readiness.authenticated.state === "yes"
    ) {
      transient = true;
      models = previous.models;
      readiness.model = { state: "unknown", verifiedAt: models.checkedAt };
      retryAt = now() + 30000;
    }
    if (rpc && readiness.operation.verifiedAt === null) readiness.operation = verified("unknown");
  } finally {
    await rpc?.close();
  }
  return result();
}
