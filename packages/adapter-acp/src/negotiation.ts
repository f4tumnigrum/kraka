import * as v from "valibot";
import {
  CAPABILITY_IDS,
  CapabilityMatrixSchema,
  type AdapterFamily,
  type CapabilityId,
  type CapabilitySupport,
} from "@kraka/protocol";
import type { CapabilityDeclaration, ModelCatalog, PayloadKind } from "@kraka/environment";
import { decodeInitialize, type AcpAuthMethod } from "./native";
import type { AcpAgentProfile } from "./profiles";

export const manualCompactMethod = "_kraka.dev/session/compact";
export const extensionNamespace = "kraka.dev";
export const acpProtocolVersion = 1;

export type AcpNegotiation = {
  list: boolean;
  load: boolean;
  resume: boolean;
  close: boolean;
  fork: boolean;
  additionalDirectories: boolean;
  image: boolean;
  audio: boolean;
  embeddedContext: boolean;
  manualCompact: { instructions: boolean } | null;
  authMethods: readonly AcpAuthMethod[];
  agent: { name: string; version: string } | null;
};
export const clientCapabilities = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  session: { compaction: {}, notices: {} },
  plan: {},
} as const;

export class AcpVersionError extends Error {
  constructor(readonly answered: number) {
    super(
      `The agent answered ACP protocol version ${answered}; this client speaks version ${acpProtocolVersion} only.`,
    );
  }
}

const extension = v.object({
  manualCompact: v.optional(v.object({ instructions: v.optional(v.boolean(), false) })),
});

export function negotiate(result: unknown): AcpNegotiation {
  const peer = decodeInitialize(result);
  if (peer.protocolVersion !== acpProtocolVersion) throw new AcpVersionError(peer.protocolVersion);
  const registered = v.safeParse(extension, peer.meta[extensionNamespace]);
  return {
    list: peer.session.list,
    load: peer.loadSession,
    resume: peer.session.resume,
    close: peer.session.close,
    fork: peer.session.fork,
    additionalDirectories: peer.session.additionalDirectories,
    image: peer.prompt.image,
    audio: peer.prompt.audio,
    embeddedContext: peer.prompt.embeddedContext,
    manualCompact: registered.success ? (registered.output.manualCompact ?? null) : null,
    authMethods: peer.authMethods,
    agent: peer.agent,
  };
}

const native = { kind: "native" } as const;
const substitute = (reason: string): CapabilitySupport => ({ kind: "substitute", reason });
const unsupported = (reason: string): CapabilitySupport => ({ kind: "unsupported", reason });

export function acpHistorySupport(
  n: Pick<AcpNegotiation, "list" | "load" | "resume">,
): CapabilitySupport {
  if (n.list && n.load) return native;
  return unsupported(
    n.list
      ? "The peer lists sessions but cannot replay one through session/load."
      : n.load
        ? "The peer loads a known session but cannot list sessions."
        : n.resume
          ? "The peer resumes sessions but advertises neither session/list nor session/load, so its history cannot be listed or read."
          : "The peer advertises no session/list, session/load or session/resume.",
  );
}

export type AcpProbeFacts = {
  profile?: AcpAgentProfile | null;
  models?: ModelCatalog | null;
  failure?: string | null;
};

export function signInStep(
  launch: { command: string; args: readonly string[] },
  n: Pick<AcpNegotiation, "authMethods"> | null,
  profile: AcpAgentProfile | null | undefined,
): string | null {
  if (profile?.signIn) return profile.signIn.join(" ");
  const terminal = n?.authMethods.find((m) => m.kind === "terminal");
  if (terminal) {
    const env = Object.entries(terminal.env).map(([k, value]) => `${k}=${value}`);
    return [...env, launch.command, ...terminal.args].join(" ");
  }
  return null;
}

export function modelOption(models: ModelCatalog | null | undefined) {
  return models && models.models.some((m) => m.id !== "default") ? models : null;
}

export function acpMatrix(n: AcpNegotiation | null, facts: AcpProbeFacts = {}) {
  if (!n) {
    const down = unsupported(
      facts.failure ?? "The registered ACP command did not complete a v1 initialize.",
    );
    return v.parse(
      CapabilityMatrixSchema,
      Object.fromEntries(CAPABILITY_IDS.map((id) => [id, down])),
    );
  }
  const profile = facts.profile ?? null;
  const models = modelOption(facts.models);
  const persisted = n.resume || n.load;
  const modes = profile?.modes ?? null;
  const rows: Record<CapabilityId, CapabilitySupport> = {
    startSession: native,
    resumeSessionAfterProcessExit: persisted
      ? native
      : unsupported(
          "The peer advertises neither session/resume nor session/load, so a session ends with its process.",
        ),
    resumeSessionAfterHostRestart: persisted
      ? substitute(
          n.resume
            ? "A new process resumes the persisted conversation. The earlier execution and its live approvals are lost."
            : "A new process reloads the persisted conversation. The earlier execution and its live approvals are lost.",
        )
      : unsupported(
          "The stdio pipes end with the host and the peer advertises no session/resume or session/load.",
        ),
    submitTextInput: native,
    submitImageInput: n.image
      ? native
      : unsupported(
          "The peer does not advertise promptCapabilities.image, and an image cannot be carried as readable text.",
        ),
    submitFileInput: native,
    streamResponse: native,
    exposeReasoning: native,
    reportToolActivity: native,
    reportRoundEnd: native,
    reportFileChanges: substitute(
      "Changes come from the diff content the agent attaches to completed tool calls. An agent that edits a file without attaching a diff reports no change for it.",
    ),
    updatePlan: native,
    stopRound: native,
    steerCurrentRound: profile?.steering
      ? native
      : unsupported(
          "ACP v1 defines no way to insert input into a running prompt, and no documented behaviour of this agent does so.",
        ),
    queueNextInput: substitute(
      "The environment keeps the queue and sends the next prompt after the current one ends. The peer never sees the queue, and whether it read a queued input is unknown.",
    ),
    steerCurrentWithAttachments: unsupported(
      "Only text is inserted into a running prompt; attachments wait for the next prompt.",
    ),
    requestCommandApproval: native,
    requestFileApproval: native,
    askStructuredQuestion: unsupported(
      "The client does not advertise elicitation, so a question from the peer arrives as message text.",
    ),
    answerApprovalChoices: native,
    answerAfterDisconnect: unsupported(
      "A pending request lives on one stdio connection. Once that connection is gone the request expires and its ID cannot be answered on a new one.",
    ),
    selectPermissionMode: modes
      ? native
      : substitute(
          "The adapter answers the agent's permission requests by the selected mode: ask forwards each one, edits allows file changes once, open allows every request once. Tools the agent runs without asking are outside this control.",
        ),
    changePermissionDuringRun: substitute(
      modes
        ? "A change selects the agent's matching documented mode and applies the adapter's answers from the next permission request."
        : "A change applies the adapter's answers from the next permission request; the agent's own modes are not changed.",
    ),
    declareSandboxEnforcement: substitute(
      "The environment constrains only the permission answers it gives. It has no independent evidence of a sandbox inside the peer.",
    ),
    forkAtRound: substitute(
      "A fork opens a new session and gives it the visible messages up to the chosen round. Tool state, reasoning, attachments and the peer's hidden context are not carried, and files on disk are not changed.",
    ),
    rollbackRounds: unsupported(
      "ACP v1 defines no conversation rollback and the peer advertises no rewind extension. Files are restored separately from the environment's checkpoints.",
    ),
    compactContext: n.manualCompact
      ? native
      : unsupported(
          "The peer advertises no manual compaction extension with a verifiable completion. Automatic compaction is shown as session activity.",
        ),
    clearSession: native,
    readHistory: acpHistorySupport(n),
    reportChildWork: unsupported(
      "The client does not negotiate subagents, so the peer reports no child sessions.",
    ),
    isolateAccounts: unsupported(
      "ACP has no credential directory or isolation guarantee, and this command's data root has not been verified.",
    ),
    checkAuthentication: unsupported(
      "ACP has no authentication status query. An Authentication required error marks the instance signed out; success does not prove the account still accepts its credentials.",
    ),
    startLogin: unsupported(
      n.authMethods.length
        ? "The peer's sign-in methods run in its own browser or terminal flow, which the environment cannot observe. The instance shows the command to run instead."
        : "The peer lists no authentication method.",
    ),
    listModels: models
      ? native
      : unsupported(
          "The agent publishes its model choices only inside a session, and no session of this instance has shown a model option yet.",
        ),
    changeModel: models
      ? native
      : unsupported("No session of this instance has shown a writable model option yet."),
    setModelOptions: models
      ? native
      : unsupported("No session of this instance has shown model options yet."),
    reportTokenUsage: substitute(
      "Context use comes from usage_update. Token counts per turn come only from agents that add the unstable usage field to the prompt result; a missing count is not zero.",
    ),
    reportQuota: unsupported(
      "ACP v1 has no query for an account balance, usage window or reset time.",
    ),
    reportCost: substitute(
      "Cost comes from the cumulative session cost an agent may attach to usage_update, in the unit it names. Agents that omit it report no cost.",
    ),
    classifyErrors: substitute(
      "Protocol error codes separate authentication, unknown methods, missing resources and cancelled requests. A usage limit is recognised only from the words of the agent's error message, and a network fault from exit and I/O evidence.",
    ),
    declareTransport: native,
    negotiateProtocol: native,
    declareTerms: unsupported(
      "The terms of the registered command and its account have not been verified. Only the ACP protocol's own licence is known.",
    ),
    provideTools: native,
    configureWorkspace: native,
    configureEnvironment: native,
  };
  return v.parse(CapabilityMatrixSchema, rows);
}

export function acpDeclaration<F extends AdapterFamily = "acp">(
  n: AcpNegotiation | null,
  checkedAt: number,
  version = 1,
  facts: AcpProbeFacts & { family?: F; authenticated?: "no" | "unknown" } = {},
): CapabilityDeclaration<F> {
  const matrix = acpMatrix(n, facts);
  const ready = { state: n ? ("yes" as const) : ("no" as const), verifiedAt: checkedAt };
  const none = { receipt: "none", deduplicate: "none", query: "none" } as const;
  const absent = { support: matrix.steerCurrentRound, readReceipt: "no", accepts: [] } as const;
  const accepts: PayloadKind[] = n ? ["text", "file", ...(n.image ? ["image" as const] : [])] : [];
  return {
    family: (facts.family ?? "acp") as F,
    version,
    checkedAt,
    readiness: {
      configured: ready,
      installed: ready,
      authenticated:
        facts.authenticated === "no"
          ? { state: "no", verifiedAt: checkedAt }
          : { state: "unknown", verifiedAt: null },
      model: { state: "unknown", verifiedAt: null },
      operation: ready,
    },
    matrix,
    input: { ...none, receipt: "proof" },
    answer: none,
    steering: {
      queueNext: { support: matrix.queueNextInput, readReceipt: "unknown", accepts },
      insertCurrent:
        matrix.steerCurrentRound.kind === "unsupported"
          ? absent
          : { support: matrix.steerCurrentRound, readReceipt: "unknown", accepts: ["text"] },
      restartCurrent: absent,
    },
    requests: {
      approval: { afterSessionLoss: "liveOnly" },
      question: { afterSessionLoss: "notResumable" },
    },
    permission: {
      modes: n ? ["ask", "edits", "open"] : [],
      enforcement: facts.profile?.modes ? "native" : "adapter",
      changeEffective: "nextTool",
    },
    endReasons: ["completed", "stopped", "failed", "unknown"],
    childWork: "unsupported",
  };
}
