import * as v from "valibot";
import { BUSINESS_WEBSOCKET_PATH, type OriginParser } from "./routes";
import { ConnectionChallengeSchema } from "./handshake";

export function canonicalHttpOrigin(raw: string, parser: OriginParser): string | null {
  if (
    !/^https?:\/\/(?:\[[0-9a-f:.\d]+\]|[^/\\@?#:%*\s]+)(?::(?!0+(?:\/?$))\d+)?\/?$/i.test(raw) ||
    raw.trim() !== raw
  )
    return null;
  try {
    const parsed = new parser(raw);
    return parsed.hostname &&
      !parsed.hostname.includes("*") &&
      (parsed.protocol === "https:" || parsed.protocol === "http:")
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
}

export function exactLinkedOrigin(raw: string, parser: OriginParser): string | null {
  const origin = canonicalHttpOrigin(raw, parser);
  if (!origin || origin !== raw || !origin.startsWith("https://")) return null;
  const { hostname } = new parser(origin);
  return hostname.endsWith(".") ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.startsWith("[") ||
    /^(?:127|0)\.\d+\.\d+\.\d+$/.test(hostname)
    ? null
    : origin;
}

const inviteToken = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function businessSocketTarget(nonce: string, inviteId?: string): string {
  return `${BUSINESS_WEBSOCKET_PATH}?nonce=${nonce}${inviteId === undefined ? "" : `&invite=${inviteId}`}`;
}

export type UpgradeDecision =
  | { kind: "reject"; status: 400 | 403 | 404 }
  | { kind: "helloOnly"; nonce: string; origin: string | null };

export type LinkedUpgrade = {
  kind: "linked";
  nonce: string;
  origin: string;
  inviteId: string | null;
};

export function admitBusinessUpgrade(
  target: string,
  origins: readonly string[],
  allowed: readonly string[],
  parser: OriginParser,
): UpgradeDecision | LinkedUpgrade {
  const [path, query] = target.split("?", 2);
  if (path !== BUSINESS_WEBSOCKET_PATH) return { kind: "reject", status: 404 };
  const fields = /^nonce=([^&]*)(?:&invite=([^&]*))?$/.exec(query ?? "");
  const nonce = fields?.[1] ?? "";
  const invite = fields?.[2];
  if (
    !fields ||
    target !== businessSocketTarget(nonce, invite) ||
    !v.is(ConnectionChallengeSchema, nonce) ||
    (invite !== undefined && !inviteToken.test(invite))
  )
    return { kind: "reject", status: 400 };
  const origin =
    origins.length === 1 && !origins[0]?.endsWith("/")
      ? canonicalHttpOrigin(origins[0] ?? "", parser)
      : null;
  if (!origins.length)
    return invite === undefined
      ? { kind: "helloOnly", origin: null, nonce }
      : { kind: "reject", status: 400 };
  if (!origin) return { kind: "reject", status: 403 };
  if (allowed.some((entry) => canonicalHttpOrigin(entry, parser) === origin))
    return invite === undefined
      ? { kind: "helloOnly", origin, nonce }
      : { kind: "reject", status: 400 };
  const linked = exactLinkedOrigin(origins[0] ?? "", parser);
  return linked
    ? { kind: "linked", nonce, origin: linked, inviteId: invite ?? null }
    : { kind: "reject", status: 403 };
}

export function checkBusinessUpgrade(
  target: string,
  origins: readonly string[],
  allowed: readonly string[],
  parser: OriginParser,
): UpgradeDecision {
  const decision = admitBusinessUpgrade(target, origins, allowed, parser);
  return decision.kind === "linked" ? { kind: "reject", status: 403 } : decision;
}
