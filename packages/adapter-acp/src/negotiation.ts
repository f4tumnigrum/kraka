import * as v from "valibot";
import {
  CAPABILITY_IDS,
  CapabilityMatrixSchema,
  type CapabilityId,
  type CapabilitySupport,
} from "@kraka/protocol";
import type { CapabilityDeclaration, PayloadKind } from "@kraka/environment";

/** The first-party extension a peer advertises under `agentCapabilities._meta["kraka.dev"].manualCompact`. */
export const manualCompactMethod = "_kraka.dev/session/compact";
export const extensionNamespace = "kraka.dev";

/** What one initialize exchange proved. A session can only narrow it. */
export type AcpNegotiation = {
  list: boolean;
  load: boolean;
  resume: boolean;
  image: boolean;
  embeddedContext: boolean;
  /** Present when the peer advertised the manual compact extension with a valid object. */
  manualCompact: { instructions: boolean } | null;
  authMethods: readonly string[];
  agent: { name: string; version: string } | null;
};
/** What the client side of this package implements and therefore announces. */
export const clientCapabilities = { session: { compaction: {} } } as const;

const flag = v.optional(v.boolean(), false);
const present = v.optional(v.object({}));
const extension = v.object({
  manualCompact: v.optional(v.object({ instructions: flag })),
});
export const agentCapabilities = v.object({
  loadSession: flag,
  sessionCapabilities: v.optional(v.object({ resume: present, list: present })),
  promptCapabilities: v.optional(v.object({ image: flag, embeddedContext: flag })),
  _meta: v.optional(v.record(v.string(), v.unknown())),
});
type Advertised = {
  agentCapabilities: v.InferOutput<typeof agentCapabilities>;
  agentInfo?: { name: string; version: string } | undefined;
  authMethods: readonly { id: string }[];
};

/** A missing boolean is false. An object capability counts when a valid object is present, `{}` included. */
export function negotiate(peer: Advertised): AcpNegotiation {
  const caps = peer.agentCapabilities;
  // Unregistered metadata never raises a permission, so a malformed extension entry reads as absent.
  const registered = v.safeParse(extension, caps._meta?.[extensionNamespace]);
  return {
    list: caps.sessionCapabilities?.list !== undefined,
    load: caps.loadSession,
    resume: caps.sessionCapabilities?.resume !== undefined,
    image: caps.promptCapabilities?.image ?? false,
    embeddedContext: caps.promptCapabilities?.embeddedContext ?? false,
    manualCompact: registered.success ? (registered.output.manualCompact ?? null) : null,
    authMethods: peer.authMethods.map((method) => method.id),
    agent: peer.agentInfo ?? null,
  };
}

const native = { kind: "native" } as const;
const substitute = (reason: string): CapabilitySupport => ({ kind: "substitute", reason });
const unsupported = (reason: string): CapabilitySupport => ({ kind: "unsupported", reason });

/** List, load and resume are separate promises of a peer. History needs both list and load. */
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

/** Every row for one instance, in `CAPABILITY_IDS` order. Each substitute states its loss and each gap its reason. */
export function acpMatrix(n: AcpNegotiation | null) {
  if (!n) {
    const down = unsupported("The registered ACP command did not complete a v1 initialize.");
    return v.parse(
      CapabilityMatrixSchema,
      Object.fromEntries(CAPABILITY_IDS.map((id) => [id, down])),
    );
  }
  const persisted = n.resume || n.load;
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
    reportFileChanges: unsupported(
      "ACP v1 has no handshake field for file diffs, and this peer has not shown an attributable diff.",
    ),
    updatePlan: unsupported(
      "ACP v1 has no handshake field for plans, and this peer has not been verified to emit plan updates.",
    ),
    stopRound: native,
    steerCurrentRound: unsupported(
      "ACP v1 defines no way to insert input into a running prompt, and the peer advertises no verified extension for it.",
    ),
    queueNextInput: substitute(
      "The environment keeps the queue and sends the next prompt after the current one ends. The peer never sees the queue, and whether it read a queued input is unknown.",
    ),
    steerCurrentWithAttachments: unsupported(
      "Inserting input into a running prompt is unavailable, with or without attachments.",
    ),
    requestCommandApproval: native,
    requestFileApproval: native,
    askStructuredQuestion: unsupported(
      "The client does not enable elicitation, so a question from the peer can only arrive as message text.",
    ),
    answerApprovalChoices: native,
    answerAfterDisconnect: unsupported(
      "A pending request lives on one stdio connection. Once that connection is gone the request expires and its ID cannot be answered on a new one.",
    ),
    selectPermissionMode: substitute(
      "The adapter enforces ask on delegated permission requests. Tools the peer runs without asking are outside this control.",
    ),
    changePermissionDuringRun: unsupported(
      "The peer publishes no mode or configuration option that can be changed during a prompt.",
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
      "A successful handshake and the listed authentication methods do not prove that the upstream account still accepts its credentials.",
    ),
    startLogin: unsupported(
      n.authMethods.length
        ? "The peer lists authentication methods, but none has been verified against an account for this instance."
        : "The peer lists no authentication method.",
    ),
    listModels: unsupported(
      "The peer publishes no model configuration option. It selects its own model.",
    ),
    changeModel: unsupported("The peer publishes no writable model option."),
    setModelOptions: unsupported("The peer publishes no model options."),
    reportTokenUsage: unsupported(
      "The peer has not been verified to send usage updates, and a missing count is not zero.",
    ),
    reportQuota: unsupported(
      "ACP v1 has no query for an account balance, usage window or reset time.",
    ),
    reportCost: unsupported("The peer has not been verified to report a cost with a currency."),
    classifyErrors: substitute(
      "Protocol error codes separate authentication, unknown methods and cancelled requests. A network fault is inferred from exit and I/O evidence, and a usage limit cannot be recognised.",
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

/** The declaration of one instance, built from what its own initialize exchange proved. */
export function acpDeclaration(
  n: AcpNegotiation | null,
  checkedAt: number,
  version = 1,
): CapabilityDeclaration<"acp"> {
  const matrix = acpMatrix(n);
  const ready = { state: n ? ("yes" as const) : ("no" as const), verifiedAt: checkedAt };
  const none = { receipt: "none", deduplicate: "none", query: "none" } as const;
  const absent = { support: matrix.steerCurrentRound, readReceipt: "no", accepts: [] } as const;
  const accepts: PayloadKind[] = n ? ["text", "file", ...(n.image ? ["image" as const] : [])] : [];
  return {
    family: "acp",
    version,
    checkedAt,
    readiness: {
      configured: ready,
      installed: ready,
      authenticated: { state: "unknown", verifiedAt: null },
      model: { state: "unknown", verifiedAt: null },
      operation: ready,
    },
    matrix,
    input: { ...none, receipt: "proof" },
    answer: none,
    steering: {
      queueNext: { support: matrix.queueNextInput, readReceipt: "unknown", accepts },
      insertCurrent: absent,
      restartCurrent: absent,
    },
    requests: {
      approval: { afterSessionLoss: "liveOnly" },
      question: { afterSessionLoss: "notResumable" },
    },
    permission: { modes: n ? ["ask"] : [], enforcement: "adapter", changeEffective: "nextTool" },
    endReasons: ["completed", "stopped", "failed", "unknown"],
    childWork: "unsupported",
  };
}
