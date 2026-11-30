import {
  EnvironmentIdSchema,
  REQUEST_METHODS,
  ThreadIdSchema,
  hasMethodPermissions,
  type EnvironmentId,
  type PermissionItem,
  type RouteCatalogRead,
  type SyncCursor,
  type ThreadId,
} from "@kraka/protocol";
import * as v from "valibot";
import type { SessionSnapshot } from "./session";

function encodeSegment(value: string) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export type ThreadLinkTarget = { environmentId: EnvironmentId; threadId: ThreadId };

export function formatThreadLink({ environmentId, threadId }: ThreadLinkTarget) {
  return `kraka://thread/${encodeSegment(environmentId)}/${encodeSegment(threadId)}`;
}

/** Each segment is decoded once. A malformed escape or an empty identifier is no link. */
function decodeTarget(environmentSegment: string | undefined, threadSegment: string | undefined) {
  if (!environmentSegment || !threadSegment) throw Error("Invalid thread link");
  try {
    return {
      environmentId: v.parse(EnvironmentIdSchema, decodeURIComponent(environmentSegment)),
      threadId: v.parse(ThreadIdSchema, decodeURIComponent(threadSegment)),
    };
  } catch {
    throw Error("Invalid thread link");
  }
}

export function parseThreadLink(raw: string): ThreadLinkTarget {
  const match = /^kraka:\/\/thread\/([^/?#]+)\/([^/?#]+)$/u.exec(raw);
  if (!match) throw Error("Invalid thread link");
  return decodeTarget(match[1], match[2]);
}

const companionOrigin =
  /^https:\/\/(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:.]+\])(?::(?:[1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d{2}|655[0-2]\d|6553[0-5]))?$/;

/**
 * The HTTPS address of the same ID pair, for a browser without a scheme handler. The IDs sit in
 * the fragment, which the browser keeps on the device. Neither address carries a credential.
 */
export function formatThreadCompanionLink({
  origin,
  environmentId,
  threadId,
}: ThreadLinkTarget & {
  /** The trusted HTTPS origin of the environment, as its saved route spells it. */
  origin: string;
}) {
  const trusted = origin.endsWith("/") ? origin.slice(0, -1) : origin;
  if (!companionOrigin.test(trusted)) throw Error("Invalid thread link origin");
  return `${trusted}/#thread/${encodeSegment(environmentId)}/${encodeSegment(threadId)}`;
}

/** The fragment of a companion address, as the receiving page reads it from its own location. */
export function parseThreadFragment(fragment: string): ThreadLinkTarget {
  const match = /^#thread\/([^/?#]+)\/([^/?#]+)$/u.exec(fragment);
  if (!match) throw Error("Invalid thread link");
  return decodeTarget(match[1], match[2]);
}

export function parseThreadCompanionLink(raw: string): ThreadLinkTarget & { origin: string } {
  const split = raw.indexOf("/#");
  const origin = split < 0 ? "" : raw.slice(0, split);
  if (!companionOrigin.test(origin)) throw Error("Invalid thread link");
  return { origin, ...parseThreadFragment(raw.slice(split + 1)) };
}

/**
 * What this session learned about the linked thread. A link opens with the thread's own
 * subscription, so the environment decides access when it answers that request.
 */
export type ThreadLinkAuthorization = {
  /** The answer to this session's open request, or null while none has arrived. */
  receipt: "accepted" | { rejected: string } | null;
  /** Rights the accepted receipt lists for this thread. */
  permissions: readonly PermissionItem[];
  /** The sealed head this session installed, or null before its first seal. */
  installed: SyncCursor | null;
  /** The head of the copy saved on this device, read without a connection. */
  cached: SyncCursor | null;
};

export type ThreadLinkOutcome =
  | { kind: "malformed" }
  /** No saved environment with a pinned identity and a route: the pairing flow takes over. */
  | ({ kind: "unknownEnvironment" } & ThreadLinkTarget)
  /** The route proved another identity. Nothing is signed for it and nothing is sent to it. */
  | ({ kind: "identityMismatch"; actualEnvironmentId: EnvironmentId | null } & ThreadLinkTarget)
  /** The verified environment refused this device's read of the thread. */
  | ({ kind: "inaccessible"; reason: string } & ThreadLinkTarget)
  /** No verified route right now. A saved copy stays readable. Nothing can be sent. */
  | ({ kind: "offline"; cached: SyncCursor | null } & ThreadLinkTarget)
  | ({ kind: "opened"; head: SyncCursor; canSend: boolean } & ThreadLinkTarget);

function linkTarget(target: string | ThreadLinkTarget): ThreadLinkTarget | null {
  if (typeof target !== "string") return target;
  try {
    return target.startsWith("#")
      ? parseThreadFragment(target)
      : target.startsWith("kraka:")
        ? parseThreadLink(target)
        : parseThreadCompanionLink(target);
  } catch {
    return null;
  }
}

/**
 * Classify one link against what the receiving device holds. A link names an environment and a
 * thread only: the route comes from this device's saved catalog and the rights from its own
 * verified session. The result is `opened` only for a sealed head of that same ID pair.
 */
export function resolveThreadLink(input: {
  /** A `kraka://` link, a companion address, a companion fragment, or an already parsed pair. */
  target: string | ThreadLinkTarget;
  /** The catalog of the receiving device. */
  catalog: RouteCatalogRead;
  /** The session this device opened for the linked environment, or null before one exists. */
  session: SessionSnapshot | null;
  authorization: ThreadLinkAuthorization | null;
}): ThreadLinkOutcome {
  const target = linkTarget(input.target);
  if (!target) return { kind: "malformed" };
  const { session, authorization } = input;
  const entry =
    input.catalog.kind === "ready"
      ? input.catalog.catalog.environments.find((row) => row.environmentId === target.environmentId)
      : undefined;
  if (!entry?.pinnedIdentity || entry.routes.length === 0)
    return { kind: "unknownEnvironment", ...target };
  const mismatch = (actualEnvironmentId: EnvironmentId | null): ThreadLinkOutcome => ({
    kind: "identityMismatch",
    actualEnvironmentId,
    ...target,
  });
  const offline: ThreadLinkOutcome = {
    kind: "offline",
    cached: authorization?.cached ?? null,
    ...target,
  };
  if (!session) return offline;
  if (session.phase === "failed") {
    const { failure } = session;
    if (failure.stage === "preDial") {
      if (failure.reason === "identityConflict") return mismatch(null);
      if (failure.reason === "pairingRequired") return { kind: "unknownEnvironment", ...target };
      return offline;
    }
    if (failure.stage === "route") {
      if (
        "reason" in failure &&
        typeof failure.reason === "object" &&
        failure.reason.kind === "wrongEnvironment"
      )
        return mismatch(failure.reason.actualEnvironmentId);
      const detail = failure.diagnostic?.detail;
      if (detail?.stage === "environmentIdentity") return mismatch(null);
    }
    return offline;
  }
  if (session.phase === "unpaired") return { kind: "unknownEnvironment", ...target };
  // Only a verified hello carries an identity. Before one, or after closing, nothing is proven.
  if (!("identity" in session)) return offline;
  if (session.identity.id !== target.environmentId) return mismatch(session.identity.id);
  if (session.phase !== "sendable" || !authorization) return offline;
  if (authorization.receipt && authorization.receipt !== "accepted")
    return { kind: "inaccessible", reason: authorization.receipt.rejected, ...target };
  const head = authorization.installed;
  if (
    authorization.receipt !== "accepted" ||
    !head ||
    head.environmentId !== target.environmentId ||
    head.scope.kind !== "thread" ||
    head.scope.threadId !== target.threadId
  )
    return offline;
  const granted = new Set(authorization.permissions);
  if (!granted.has(REQUEST_METHODS.openThreadSubscription.permission))
    return { kind: "inaccessible", reason: "forbidden", ...target };
  return {
    kind: "opened",
    head,
    canSend: hasMethodPermissions(REQUEST_METHODS.sendInput, granted),
    ...target,
  };
}
