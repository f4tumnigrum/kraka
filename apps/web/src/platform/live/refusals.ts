import type { SessionSnapshot } from "@kraka/client-runtime";
import { type MessageKey, Refusal } from "@kraka/interface-core";
import type { CommandReceipt, RouteDiagnostic, RouteFailureReason } from "@kraka/protocol";
import type { ScopeProblem } from "./link";

type Failure = Extract<SessionSnapshot, { phase: "failed" }>["failure"];
type Unpaired = Extract<SessionSnapshot, { phase: "unpaired" }>["reason"];
type Rejection = Extract<CommandReceipt, { kind: "rejected" }>["failure"];
type Rejected = Extract<CommandReceipt, { kind: "rejected" }>;

export function notConnected(): Promise<never> {
  return Promise.reject(new Refusal("local.client.offline"));
}

function unpairedProblem(reason: Unpaired): MessageKey {
  switch (reason) {
    case "keyMissing":
      return "local.web.maybe_lost";
    case "keyUnusable":
      return "local.web.key_unusable";
    case "pendingExchange":
      return "local.client.pairing_waiting";
    default:
      return "local.client.needs_pairing";
  }
}

function diagnosticProblem(detail: RouteDiagnostic["detail"]): MessageKey {
  switch (detail.stage) {
    case "authentication":
      return authenticationProblem(detail.reason);
    case "tlsCertificate":
    case "sshHostKey":
      return "local.client.tls_mismatch";
    case "environmentIdentity":
      return detail.reason === "nonceMismatch"
        ? "err.auth.daemon_proof_invalid"
        : "local.client.identity_changed";
    case "protocolVersion":
      return detail.remoteVersion.major > detail.localVersion.major
        ? "local.client.client_too_old"
        : "local.client.daemon_too_old";
  }
}

function authenticationProblem(
  reason: Extract<RouteFailureReason, { kind: "authenticationRejected" }>["reason"],
): MessageKey {
  switch (reason) {
    case "unknownKey":
      return "local.client.needs_pairing";
    case "revokedKey":
      return "err.auth.device_revoked";
    case "keyExpired":
      return "err.auth.device_expired";
    case "invalidSignature":
      return "err.auth.proof_invalid";
    case "challengeExpired":
      return "err.generic.retryable";
    case "unsupportedProtocolVersion":
      return "local.client.client_too_old";
  }
}

function routeProblem(reason: RouteFailureReason): MessageKey {
  if (typeof reason === "object") {
    return reason.kind === "wrongEnvironment"
      ? "local.client.env_changed"
      : authenticationProblem(reason.reason);
  }
  switch (reason) {
    case "noResponse":
      return "err.daemon.unresponsive";
    case "connectionRefused":
      return "err.daemon.not_running";
    case "authorizationRejected":
      return "err.auth.peer_rejected";
    case "insecureContext":
      return "local.web.insecure_context";
    case "revoked":
      return "err.auth.device_revoked";
  }
}

const pairingReasons: Readonly<Record<string, MessageKey>> = {
  expired: "err.pair.expired",
  notSelected: "local.client.pairing_refused",
  cancelled: "local.client.pairing_refused",
  invalidProof: "err.auth.proof_invalid",
  alreadyExchanged: "local.client.code_reused",
  pairingSummaryMismatch: "local.client.pairing_abandoned",
  unexpectedPairingReply: "local.client.pairing_abandoned",
  invalidPairingReply: "local.client.pairing_abandoned",
};

function failureProblem(failure: Failure): MessageKey {
  switch (failure.stage) {
    case "preDial":
      switch (failure.reason) {
        case "insecureContext":
          return "local.web.insecure_context";
        case "identityConflict":
          return "local.client.identity_changed";
        case "pairingRequired":
        case "noSameOriginRoute":
          return "local.client.needs_pairing";
        case "invalidCatalog":
        case "unsupportedFormat":
          return "local.web.storage_unavailable";
        case "catalogChanged":
          return "local.web.catalog_changed";
        case "originMismatch":
          return "local.web.origin_mismatch";
      }
      return "err.generic.final";
    case "credentials":
      return failure.reason === "storageUnavailable"
        ? "local.web.storage_unavailable"
        : "local.web.key_unusable";
    case "route":
      if (failure.diagnostic !== undefined && failure.diagnostic.detail.stage !== "authentication")
        return diagnosticProblem(failure.diagnostic.detail);
      return "reason" in failure
        ? routeProblem(failure.reason)
        : diagnosticProblem(failure.diagnostic.detail);
    case "handshake":
      return pairingReasons[failure.reason] ?? "err.generic.final";
    case "connection":
      return failure.reason === "signingFailed"
        ? "local.web.key_unusable"
        : "local.client.connection_lost";
    case "configuration":
      return "err.generic.retryable";
  }
}

export function sessionProblem(snapshot: SessionSnapshot): MessageKey | null {
  switch (snapshot.phase) {
    case "closed":
      return "local.client.offline";
    case "unpaired":
      return unpairedProblem(snapshot.reason);
    case "helloVerified":
      return snapshot.unpairedReason === null ? null : unpairedProblem(snapshot.unpairedReason);
    case "failed":
      return failureProblem(snapshot.failure);
    default:
      return null;
  }
}

const workspaceReasons: Readonly<
  Record<Extract<Rejection, { kind: "workspaceRefused" }>["reason"], MessageKey>
> = {
  bindingUnavailable: "err.workspace.not_active",
  outsideRoot: "err.workspace.path_outside_root",
  danglingLink: "err.fs.not_found",
  privatePath: "err.workspace.path_denied",
  missing: "err.fs.not_found",
  notFile: "err.fs.not_a_file",
  notDirectory: "err.fs.not_a_dir",
  notText: "err.tool.not_text",
  unreadable: "err.fs.denied",
  cursorInvalid: "err.log.intervened",
  contentMismatch: "err.fs.stale",
  editorUnavailable: "local.client.desktop.editor_not_found",
};

const projectReasons: Readonly<
  Record<Extract<Rejection, { kind: "projectRefused" }>["reason"], MessageKey>
> = {
  missing: "why.addp.missing",
  notDirectory: "why.addp.notDirectory",
  unreadable: "why.addp.unreadable",
  privatePath: "why.addp.private",
  notCreatable: "why.addp.missing",
  replacedDirectory: "err.generic.retryable",
  scratch: "err.project.scratch_fixed",
  versionConflict: "err.project.version_conflict",
  threadCountChanged: "err.project.thread_count_changed",
  roundRunning: "err.project.round_running",
};

const plainReasons: Readonly<Record<string, MessageKey>> = {
  unsupported: "err.proto.unavailable",
  notFound: "local.client.scope_removed",
  crossRepository: "err.forge.foreignLocator",
  invalidState: "err.log.intervened",
  idConflict: "err.proto.cmd_conflict",
  expired: "err.generic.expired",
  executorDisabled: "err.binding.executor_disabled",
  queueHeld: "err.queue.changed",
  notQueueHead: "err.queue.mismatch",
  unsafeToRetry: "err.proto.cmd_outcome_unknown",
  cursorExpired: "err.sync.not_subscribed",
  staleSequence: "err.generic.retryable",
  invalidProof: "err.auth.proof_invalid",
  sizeMismatch: "local.client.integrity_mismatch",
};

const executorReasons: Readonly<
  Record<Extract<Rejection, { kind: "executorRefused" }>["reason"], MessageKey>
> = {
  reservedVariable: "err.exec.reserved_variable",
  duplicateVariable: "err.exec.duplicate_variable",
  missingSecret: "err.exec.missing_secret",
  unknownModel: "err.exec.unknown_model",
  noEndpoint: "err.exec.no_endpoint",
  programNotFound: "err.exec.program_not_found",
  unknownAgent: "err.exec.unknown_agent",
  roundRunning: "err.exec.round_running",
};

export function rejectionProblem(failure: Rejection): MessageKey {
  switch (failure.kind) {
    case "missingPermission":
      return "local.client.tier_insufficient";
    case "permissionLimited":
      return "err.auth.restricted_constraint";
    case "queueConflict":
      return failure.reason === "leftQueue" ? "err.turn.not_queued" : "err.queue.changed";
    case "worktreeRestoreFailed":
      return failure.reason === "sourceUnavailable" ? "err.workspace.cleaned" : "err.generic.final";
    case "threadVersionConflict":
      return "local.threads.conflict";
    case "settingLocked":
      return "err.setting.not_settable";
    case "unrecognizedSetting":
      return "err.setting.unknown_key";
    case "attachmentRefused":
      return plainReasons[failure.reason] ?? "err.generic.final";
    case "gitRefused":
      return `err.git.${failure.reason}`;
    case "workspaceRefused":
      return workspaceReasons[failure.reason];
    case "projectRefused":
      return projectReasons[failure.reason];
    case "usageWindowTooWide":
      return "err.usage.query_too_large";
    case "settingVersionConflict":
    case "scheduleConflict":
    case "todoChanged":
      return "err.log.intervened";
    case "scheduleBusy":
      return "err.daemon.busy";
    case "previewRefused":
    case "scheduleRefused":
      return "err.generic.final";
    case "executorRefused":
      return executorReasons[failure.reason];
    case "modeLimited":
      return `err.mode.${failure.limitedBy}`;
    default:
      return plainReasons[failure.kind] ?? "err.generic.final";
  }
}

export function receiptProblem(receipt: CommandReceipt): MessageKey | null {
  switch (receipt.kind) {
    case "accepted":
      return null;
    case "rejected":
      return rejectionProblem(receipt.failure);
    case "programError":
      return "err.generic.final";
  }
}

export function refusalOf(receipt: CommandReceipt): Refusal | null {
  const key = receiptProblem(receipt);
  return key === null ? null : new Refusal(key);
}

function refusedScope(receipt: CommandReceipt): MessageKey | null {
  if (receipt.kind !== "rejected") return receiptProblem(receipt);
  const failure: Rejected["failure"] = receipt.failure;
  if (failure.kind === "missingPermission") return "local.client.scope_denied";
  if (failure.kind === "notFound") return "err.conv.not_found";
  return rejectionProblem(failure);
}

export function scopeProblem(problem: ScopeProblem | null): MessageKey | null {
  if (problem === null) return null;
  switch (problem.kind) {
    case "reset":
      return problem.reason === "authorizationChanged"
        ? "local.client.scope_denied"
        : "err.sync.not_subscribed";
    case "ended":
      switch (problem.reason) {
        case "clientClosed":
          return null;
        case "authorizationRevoked":
          return "local.client.scope_denied";
        default:
          return "err.sync.not_subscribed";
      }
    case "refused":
      return refusedScope(problem.receipt);
  }
}
