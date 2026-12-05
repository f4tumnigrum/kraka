import { realpath } from "node:fs/promises";
import * as v from "valibot";
import {
  CAPABILITY_IDS,
  CapabilityMatrixSchema,
  type CapabilityId,
  type ExecutorRefreshed,
  type InstancePermission,
} from "@kraka/protocol";
import type { CapabilityDeclaration, Readiness } from "@kraka/environment";
import { modelsSchema } from "./native";
import { openPiProcess, piEnvironment, type PiLaunch } from "./launch";

type Catalog = NonNullable<ExecutorRefreshed["models"]>;
export type PiProbe = {
  account: string | null;
  binaryVersion: string | null;
  compatibilityAdvisory: ExecutorRefreshed["compatibilityAdvisory"];
  models: Catalog | null;
  declaration: CapabilityDeclaration<"pi">;
};
async function cli(launch: PiLaunch, args: string[]) {
  const child = Bun.spawn([launch.executable, ...args], {
    cwd: launch.cwd,
    env: piEnvironment(launch),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: 10_000,
  });
  const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  return { code, output };
}
export async function checkPiAccount(launch: PiLaunch, model: string): Promise<Readiness> {
  const provider = model.split("/")[0];
  if (!provider) return { state: "unknown", verifiedAt: null };
  const { code } = await cli(launch, [
    "auth",
    "check",
    "--provider",
    provider,
    "--json",
    "--no-refresh",
  ]);
  return { state: code === 0 ? "yes" : code === 1 ? "no" : "unknown", verifiedAt: Date.now() };
}
type Row = "native" | { substitute: string } | { unsupported: string };
export type PiQueries = { tree: boolean; levels: boolean; stats: boolean; hostTools: boolean };
const missing = (command: string) => ({
  unsupported: `This Pi binary did not answer the ${command} query the row depends on`,
});
export function piCapabilityRows(q: PiQueries): Record<CapabilityId, Row> {
  const tree = (row: Row): Row => (q.tree ? row : missing("get_entries"));
  const stats = (row: Row): Row => (q.stats ? row : missing("get_session_stats"));
  return {
    startSession: "native",
    resumeSessionAfterProcessExit: "native",
    resumeSessionAfterHostRestart: {
      substitute:
        "A new Pi process reopens the same session file. Progress of the interrupted run, its queue and its open confirmations are lost",
    },
    submitTextInput: "native",
    submitImageInput: "native",
    submitFileInput: {
      substitute:
        "The resident RPC process has no file input. Pi receives the path of the stored file on this machine, not its bytes",
    },
    streamResponse: "native",
    exposeReasoning: "native",
    reportToolActivity: "native",
    reportRoundEnd: "native",
    reportFileChanges: "native",
    updatePlan: {
      unsupported: "No trusted plan extension is loaded, so Pi reports no structured plan steps",
    },
    stopRound: "native",
    steerCurrentRound: "native",
    queueNextInput: "native",
    steerCurrentWithAttachments: "native",
    requestCommandApproval: {
      substitute:
        "The kraka tool policy extension asks before a command tool runs. Tools that bypass the tool_call hook are not covered",
    },
    requestFileApproval: {
      substitute:
        "The kraka tool policy extension asks before edit and write run. Changes made through other tools are not covered",
    },
    askStructuredQuestion: "native",
    answerApprovalChoices: {
      substitute:
        "Pi confirms once with allow or deny. A permanent approval and an edited approval are not offered",
    },
    answerAfterDisconnect: {
      unsupported:
        "A confirmation lives in the memory of one Pi process and ends with it. A reopened session cannot answer it",
    },
    selectPermissionMode: {
      substitute:
        "The modes are enforced by the kraka tool policy extension on Pi tool calls, not by Pi or the operating system",
    },
    changePermissionDuringRun: {
      substitute:
        "The tool policy is fixed when a Pi process starts. A new mode applies from the next process of an idle session, never to running work",
    },
    declareSandboxEnforcement: {
      substitute:
        "Only tool calls are checked. The Pi process keeps the file and network rights of the account that started it",
    },
    forkAtRound: tree("native"),
    rollbackRounds: tree({
      substitute:
        "The resident RPC process cannot move the active leaf in place. It forks before the first removed user entry into a new session file. The original branch and file are kept, and files on disk are not restored",
    }),
    compactContext: tree("native"),
    clearSession: "native",
    readHistory: tree("native"),
    reportChildWork: {
      unsupported:
        "No trusted subagent extension is loaded, so Pi reports no child work with its own identity",
    },
    isolateAccounts: "native",
    checkAuthentication: "native",
    startLogin: {
      unsupported:
        "The interactive pi auth login flow has no recorded protocol sample to drive or verify here",
    },
    listModels: "native",
    changeModel: "native",
    setModelOptions: q.levels ? "native" : missing("get_available_thinking_levels"),
    reportTokenUsage: stats("native"),
    reportQuota: {
      unsupported: "The Pi RPC protocol reports no subscription quota or reset window",
    },
    reportCost: stats("native"),
    classifyErrors: {
      substitute:
        "Pi has no error codes. Failures are classified from the auth check, process exit, pipe state and final stop reason. Other text stays an unclassified diagnostic",
    },
    declareTransport: "native",
    negotiateProtocol: {
      substitute:
        "Pi RPC has no handshake. The version and each read-only query are probed one by one, so a write command is known to exist only when it is first used",
    },
    declareTerms: {
      unsupported:
        "Third-party access and billing terms of the selected provider and plan are not verified",
    },
    provideTools: q.hostTools
      ? "native"
      : {
          unsupported: "This Pi binary did not register the kraka tool from the trusted extension",
        },
    configureWorkspace: "native",
    configureEnvironment: "native",
  };
}
export const piMinimumVersion = "1.1.0";
export const piVerifiedVersion = "1.8.0";
export function parsePiVersion(output: string) {
  return output.trim().match(/^(?:pi\s+)?v?(\d+\.\d+\.\d+)(?:[-+][\w.]+)?$/i)?.[1] ?? null;
}
const thinkingLevels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
export function piThinkingLevels(model: {
  reasoning?: boolean | undefined;
  thinkingLevelMap?: Readonly<Record<string, unknown>> | undefined;
}) {
  if (!model.reasoning) return [];
  return thinkingLevels.filter((level) => {
    const mapped = model.thinkingLevelMap?.[level];
    if (mapped === null) return false;
    return level === "xhigh" || level === "max" ? mapped !== undefined : true;
  });
}
export async function probePi(
  launch: PiLaunch,
  permission: InstancePermission,
  selectedModel: string | null = null,
  previous?: PiProbe,
): Promise<PiProbe> {
  const unknown = { state: "unknown", verifiedAt: null } as const;
  const dated = (state: Readiness["state"]): Readiness => ({ state, verifiedAt: Date.now() });
  const readiness: ExecutorRefreshed["readiness"] = {
    configured: dated("yes"),
    installed: unknown,
    authenticated: unknown,
    model: unknown,
    operation: unknown,
  };
  let binaryVersion: string | null = null;
  let compatibilityAdvisory: PiProbe["compatibilityAdvisory"] = null;
  let models: Catalog | null = null;
  const queries: PiQueries = { tree: false, levels: false, stats: false, hostTools: false };
  try {
    const version = await cli(launch, ["--version"]);
    readiness.installed = dated(version.code === 0 ? "yes" : "no");
    binaryVersion = parsePiVersion(version.output);
    if (
      !binaryVersion ||
      Bun.semver.order(binaryVersion, piMinimumVersion) < 0 ||
      version.code !== 0
    )
      compatibilityAdvisory = "unsupported";
    else {
      const peer = await openPiProcess(launch, 1, permission.selected, { kind: "probe" });
      try {
        const data = v.parse(modelsSchema, await peer.rpc.request("get_available_models"));
        const current = peer.state.model;
        models = {
          checkedAt: Date.now(),
          models: data.models.map((m) => ({
            id: `${m.provider}/${m.id}`,
            slug: m.id,
            displayName: m.name,
            isDefault: m.id === current?.id && m.provider === current.provider,
            ...(m.contextWindow ? { contextWindowTokens: m.contextWindow } : {}),
            options: piThinkingLevels(m).length
              ? { thinkingLevel: { kind: "enum", values: piThinkingLevels(m) } }
              : {},
          })),
        };
        queries.hostTools = peer.hostTools;
        const answers = (command: string) =>
          peer.rpc.request(command, {}, 10_000).then(
            () => true,
            () => false,
          );
        queries.tree = await answers("get_entries");
        queries.levels = await answers("get_available_thinking_levels");
        queries.stats = await answers("get_session_stats");
        const model = selectedModel ?? (current ? `${current.provider}/${current.id}` : null);
        readiness.model = dated(models.models.some((m) => m.id === model) ? "yes" : "no");
        readiness.operation = dated("yes");
        if (model) readiness.authenticated = await checkPiAccount(launch, model);
      } finally {
        await peer.close();
      }
    }
  } catch {
    if (readiness.installed.state === "unknown") readiness.installed = dated("no");
    else if (readiness.operation.state !== "yes") {
      readiness.operation = dated("no");
      compatibilityAdvisory = "broken";
    }
  }
  const unavailable = {
    kind: "unsupported",
    reason: "The Pi RPC process of this instance could not be verified",
  } as const;
  const verified = readiness.operation.state === "yes";
  const rows = piCapabilityRows(queries);
  const matrix = v.parse(
    CapabilityMatrixSchema,
    Object.fromEntries(
      CAPABILITY_IDS.map((id) => {
        const row = rows[id];
        return [
          id,
          !verified
            ? unavailable
            : row === "native"
              ? { kind: "native" }
              : "substitute" in row
                ? { kind: "substitute", reason: row.substitute }
                : { kind: "unsupported", reason: row.unsupported },
        ];
      }),
    ),
  );
  const modes = verified
    ? ["ask", "edits", "open"].slice(0, ["ask", "edits", "open"].indexOf(permission.ceiling) + 1)
    : [];
  const none = { receipt: "none", deduplicate: "none", query: "none" } as const;
  const refused = (reason: string) =>
    ({ support: { kind: "unsupported", reason }, readReceipt: "no", accepts: [] }) as const;
  const steering = (id: "steerCurrentRound" | "queueNextInput") =>
    matrix[id].kind === "native"
      ? ({ support: matrix[id], readReceipt: "unknown", accepts: ["text", "image"] } as const)
      : refused(unavailable.reason);
  const declaration: CapabilityDeclaration<"pi"> = {
    family: "pi",
    version: previous?.declaration.version ?? 1,
    checkedAt: Date.now(),
    matrix,
    readiness,
    input: none,
    answer: none,
    steering: {
      queueNext: steering("queueNextInput"),
      insertCurrent: steering("steerCurrentRound"),
      restartCurrent: refused("Pi cannot replace the running round with a new input"),
    },
    requests: {
      question: { afterSessionLoss: "liveOnly" },
      approval: { afterSessionLoss: "liveOnly" },
    },
    permission: {
      enforcement: verified ? "adapter" : "unknown",
      changeEffective: "restart",
      modes,
    },
    endReasons: ["completed", "stopped", "failed", "unknown"],
    childWork: "unsupported",
  };
  if (
    previous &&
    (!Bun.deepEquals(previous.declaration.matrix, matrix) ||
      !Bun.deepEquals(previous.declaration.permission, declaration.permission) ||
      binaryVersion !== previous.binaryVersion ||
      !Bun.deepEquals(models?.models, previous.models?.models) ||
      Object.entries(readiness).some(
        ([k, val]) =>
          previous.declaration.readiness[k as keyof typeof readiness].state !== val.state,
      ))
  )
    declaration.version++;
  let account: string | null = null;
  if (readiness.authenticated.state === "yes")
    try {
      account = new Bun.CryptoHasher("sha256")
        .update(await realpath(launch.accountDirectory))
        .digest("hex");
    } catch {
      account = null;
    }
  return { account, binaryVersion, compatibilityAdvisory, models, declaration };
}
