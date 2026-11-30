import { realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  DesktopOpenRequestIdSchema,
  DesktopOpenRequestSchema,
  type DesktopOpenRefusal,
  type DesktopOpenRequestId,
  type EnvironmentId,
  type ProjectId,
} from "@kraka/protocol";
import { submitDesktopOpen, type DesktopOpenEndpoint } from "@kraka/client-runtime/desktop-open";
import * as v from "valibot";

export type OpenDirectoryRecord = { requestId: DesktopOpenRequestId } & (
  | { kind: "opened"; environmentId: EnvironmentId; projectId: ProjectId }
  | { kind: "refused"; reason: DesktopOpenRefusal }
  /** The argument is a network address, or it names no existing directory. */
  | { kind: "invalidTarget"; reason: "networkAddress" | "notDirectory" }
  | { kind: "hostUnavailable" }
  | { kind: "unconfirmed" }
);

/**
 * The physical directory an argument names, with filesystem links followed. A network address is
 * a different input type: it is never read as a relative path.
 */
export function physicalOpenTarget(
  argument: string,
  cwd: string,
): { kind: "directory"; path: string } | { kind: "networkAddress" | "notDirectory" } {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(argument)) return { kind: "networkAddress" };
  try {
    const path = realpathSync.native(resolve(cwd, argument));
    return statSync(path).isDirectory() ? { kind: "directory", path } : { kind: "notDirectory" };
  } catch {
    return { kind: "notDirectory" };
  }
}

/** One invocation: one new request ID, one write, no retry and no launch of the desktop host. */
export async function openDirectory(
  argument: string,
  options: { cwd: string; endpoint?: DesktopOpenEndpoint; timeoutMs?: number },
): Promise<OpenDirectoryRecord> {
  const requestId = v.parse(DesktopOpenRequestIdSchema, crypto.randomUUID());
  const target = physicalOpenTarget(argument, options.cwd);
  if (target.kind !== "directory") return { kind: "invalidTarget", requestId, reason: target.kind };
  const request = v.safeParse(DesktopOpenRequestSchema, {
    kind: "desktop.open",
    requestId,
    directory: target.path,
  });
  if (!request.success) return { kind: "invalidTarget", requestId, reason: "notDirectory" };
  const outcome = await submitDesktopOpen(request.output, options);
  if (outcome.kind !== "result") return { kind: outcome.kind, requestId };
  const { result } = outcome;
  return result.kind === "opened"
    ? {
        kind: "opened",
        requestId,
        environmentId: result.environmentId,
        projectId: result.projectId,
      }
    : { kind: "refused", requestId, reason: result.reason };
}

/** `kraka open DIR`. Exit 0 only for a confirmed open. Every record names its request ID. */
export async function openDirectoryCli(args: string[]) {
  const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
  const [argument] = positionals;
  if (argument === undefined || positionals.length !== 1) throw Error("Expected open DIR");
  const record = await openDirectory(argument, { cwd: process.cwd() });
  console.log(JSON.stringify(record));
  if (record.kind === "opened") return;
  const reason = "reason" in record ? `${record.kind}/${record.reason}` : record.kind;
  throw Error(`Desktop open failed: ${reason} (request ${record.requestId})`);
}
