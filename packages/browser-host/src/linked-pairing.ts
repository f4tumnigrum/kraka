import * as v from "valibot";
import {
  base64url,
  businessSocketTarget,
  canonicalHttpOrigin,
  DEFAULT_DEVICE_PERMISSIONS,
  exactLinkedOrigin,
  PairingRequestIdSchema,
  RouteIdSchema,
  type EnvironmentId,
  type PendingRegistration,
  type Route,
} from "@kraka/protocol";
import {
  isLinkedInvite,
  readInviteLink,
  RouteAttempt,
  type InviteLink,
} from "@kraka/client-runtime";
import { browserSocketFactory, type BrowserSocketFactory } from "./control-socket";
import { exchangePending, routeHost } from "./session";
import {
  createBrowserCredentials,
  createBrowserPlatform,
  dropLinkedEnvironment,
  pinLinkedEnvironment,
  readBrowserCatalog,
} from "./storage";

export type LinkedProblem =
  | "malformed"
  | "pageNotLinkable"
  | "otherNetwork"
  | "known"
  | "unreachable"
  | "expired"
  | "declined"
  | "outdated"
  | "mismatch"
  | "other";

export type LinkedStep =
  | { readonly kind: "connecting" }
  | { readonly kind: "confirming"; readonly code: string }
  | { readonly kind: "paired"; readonly environmentId: EnvironmentId; readonly origin: string }
  | { readonly kind: "failed"; readonly problem: LinkedProblem };

export type ProbeAnswer = number | "opaque" | "failed";

export interface LinkedPairingOptions {
  readonly control?: BrowserSocketFactory;
  readonly probe?: (url: string, mode: "cors" | "no-cors") => Promise<ProbeAnswer>;
  readonly blocked?: (origin: string) => () => boolean;
}

const declinedReasons = new Set(["notSelected", "cancelled"]);
const expiredReasons = new Set(["expired", "alreadyExchanged"]);
const refusedClose = 4001;
const inviteToken = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function browserProbe(url: string, mode: "cors" | "no-cors"): Promise<ProbeAnswer> {
  try {
    const reply = await fetch(url, {
      mode,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    return reply.type === "opaque" ? "opaque" : reply.status;
  } catch {
    return "failed";
  }
}

function violationWatch(origin: string): () => boolean {
  const target = typeof document === "undefined" ? null : document;
  if (target === null) return () => false;
  const host = new URL(origin).host;
  let seen = false;
  const listen = (event: SecurityPolicyViolationEvent) => {
    if (!event.effectiveDirective.startsWith("connect-src")) return;
    try {
      if (new URL(event.blockedURI).host === host) seen = true;
    } catch {
      return;
    }
  };
  target.addEventListener("securitypolicyviolation", listen);
  return () => {
    target.removeEventListener("securitypolicyviolation", listen);
    return seen;
  };
}

export function linkedInviteOf(text: string): InviteLink | LinkedProblem {
  const invite = readInviteLink(text.trim(), URL);
  if (invite === null || !inviteToken.test(invite.inviteId)) return "malformed";
  const page = exactLinkedOrigin(canonicalHttpOrigin(location.origin, URL) ?? "", URL);
  if (page === null) return "pageNotLinkable";
  if (canonicalHttpOrigin(invite.origin, URL) === page) return "known";
  return isLinkedInvite(location.origin, invite, URL) ? invite : "otherNetwork";
}

export function pairLinkedMachine(
  text: string,
  report: (step: LinkedStep) => void,
  options: LinkedPairingOptions = {},
): () => void {
  const probe = options.probe ?? browserProbe;
  const watch = options.blocked ?? violationWatch;
  let done = false;
  let attempt: RouteAttempt | null = null;
  let pending: PendingRegistration | null = null;
  let pinned: EnvironmentId | null = null;
  let closeCode: number | undefined;
  let blocked: (() => boolean) | null = null;
  const seenBlocked = () => {
    const stop = blocked;
    blocked = null;
    return stop?.() ?? false;
  };

  const rollback = async (credentials: ReturnType<typeof createBrowserCredentials> | null) => {
    const held = pending;
    pending = null;
    if (credentials !== null && held !== null) await credentials.abandon(held).catch(() => null);
    if (pinned !== null) await dropLinkedEnvironment(pinned).catch(() => false);
    pinned = null;
  };

  let credentials: ReturnType<typeof createBrowserCredentials> | null = null;
  const fail = (problem: LinkedProblem) => {
    if (done) return;
    done = true;
    seenBlocked();
    attempt?.close();
    attempt = null;
    void rollback(credentials).finally(() => report({ kind: "failed", problem }));
  };

  const diagnose = async (invite: InviteLink): Promise<LinkedProblem> => {
    const nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const status = await probe(
      `${invite.origin}${businessSocketTarget(nonce, invite.inviteId)}`,
      "cors",
    );
    if (status === 410) return "expired";
    if (typeof status === "number") return "unreachable";
    if (seenBlocked()) return "otherNetwork";
    const reachable = await probe(`${invite.origin}/ws`, "no-cors");
    if (seenBlocked()) return "otherNetwork";
    return reachable === "failed" ? "unreachable" : "outdated";
  };

  const start = async () => {
    const read = linkedInviteOf(text);
    if (typeof read === "string") return fail(read);
    const invite = read;
    const environmentId = invite.identity.id;
    const catalog = await readBrowserCatalog().catch(() => null);
    if (done) return;
    if (catalog?.kind !== "ready") return fail("other");
    const row = catalog.catalog.environments.find((e) => e.environmentId === environmentId);
    credentials = createBrowserCredentials({
      origin: location.origin,
      environmentId,
      showPending(summary) {
        if (!done) report({ kind: "confirming", code: summary.confirmationCode });
      },
    });
    const found = await credentials.discover(environmentId);
    if (done) return;
    if (found.kind === "storageUnavailable") return fail("other");
    if (found.kind === "available" && found.registration.kind === "registered")
      return fail("known");
    if (found.kind !== "notRegistered" && (await credentials.forget()) !== "removed")
      return fail("other");
    if (done) return;
    const routeId = v.parse(RouteIdSchema, `${environmentId}-linked`);
    const route: Route = {
      id: routeId,
      environmentId,
      kind: new URL(invite.origin).hostname.endsWith(".ts.net") ? "userMesh" : "lan",
      endpoint: invite.origin,
      status: { kind: "untested" },
    };
    const platform = createBrowserPlatform(credentials, options.control ?? browserSocketFactory);
    blocked = watch(invite.origin);
    let verified = false;
    const held: RouteAttempt = new RouteAttempt(
      route,
      invite.identity,
      routeHost(platform, null, (code) => {
        closeCode = code;
      }),
      {
        verified(hello) {
          verified = true;
          seenBlocked();
          void (async () => {
            const pin = await pinLinkedEnvironment(invite, hello.identity, routeId);
            if (done) return;
            if (pin === "conflict") return fail("mismatch");
            if (pin === "commitFailed") return fail("other");
            if (pin === "pinned" && !row?.pinnedIdentity) pinned = environmentId;
            const owner = credentials;
            if (owner === null) return fail("other");
            const key = await owner.createDeviceKey();
            const registration: PendingRegistration = {
              kind: "pendingExchange",
              identity: hello.identity,
              ...key,
              target:
                invite.projectId === null
                  ? { kind: "environment", environmentId }
                  : { kind: "project", projectId: invite.projectId },
              inviteId: invite.inviteId,
              requestId: v.parse(PairingRequestIdSchema, crypto.randomUUID()),
              claimId: null,
              requestedPermissions: [...DEFAULT_DEVICE_PERMISSIONS],
            };
            const begun = await owner.begin(registration);
            if (done) return;
            if (begun !== "stored" && begun !== "unchanged") return fail("other");
            pending = registration;
            exchangePending(
              platform,
              held,
              hello,
              registration,
              () => !done && attempt === held,
              () => {
                if (done) return;
                done = true;
                pending = null;
                pinned = null;
                held.close(1000);
                attempt = null;
                report({ kind: "paired", environmentId, origin: invite.origin });
              },
              (failure) => {
                const reason = "reason" in failure ? String(failure.reason) : "";
                if (declinedReasons.has(reason)) return fail("declined");
                if (expiredReasons.has(reason)) return fail("expired");
                fail("other");
              },
            );
          })().catch(() => fail("other"));
        },
        authorized() {},
        configured() {},
        frame() {},
        failed(reason, detail) {
          if (done) return;
          if (verified) return fail(closeCode === refusedClose ? "declined" : "unreachable");
          if (typeof reason === "object" && reason.kind === "wrongEnvironment")
            return fail("mismatch");
          if (detail?.stage === "environmentIdentity")
            return fail(detail.reason === "nonceMismatch" ? "other" : "mismatch");
          if (detail?.stage === "protocolVersion") return fail("outdated");
          if (detail?.stage === "tlsCertificate") return fail("unreachable");
          void diagnose(invite).then(fail, () => fail("unreachable"));
        },
      },
      invite.inviteId,
    );
    attempt = held;
    report({ kind: "connecting" });
    held.open();
  };

  queueMicrotask(() => {
    void start().catch(() => fail("other"));
  });
  return () => {
    if (done) return;
    done = true;
    seenBlocked();
    attempt?.close();
    attempt = null;
    void rollback(credentials);
  };
}
