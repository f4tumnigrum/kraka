import * as v from "valibot";
import { EnvironmentIdSchema, ProjectIdSchema } from "./ids";

/** One request and one reply per connection of the desktop host's per-user local endpoint. */
export const DESKTOP_OPEN_LIMITS = {
  /** UTF-8 bytes of one request or reply, its line terminator included. */
  maxMessageBytes: 65_536,
  /** The command waits this long for the reply that carries its request ID. */
  replyTimeoutMs: 10_000,
} as const;
export const DESKTOP_OPEN_SOCKET = "desktop-open.sock";
export const DESKTOP_OPEN_PIPE_PREFIX = "kraka-desktop-open-";

const uuidV4 = v.pipe(
  v.string(),
  v.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
);
export const DesktopOpenRequestIdSchema = v.pipe(uuidV4, v.brand("DesktopOpenRequestId"));
export type DesktopOpenRequestId = v.InferOutput<typeof DesktopOpenRequestIdSchema>;

/** An absolute POSIX, drive or UNC path. A network URL is another input type and never parses. */
const physicalDirectory = v.pipe(
  v.string(),
  v.maxLength(32_767),
  v.regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/),
);

/**
 * The local command-line contract of `kraka open DIR`. It names a directory the command resolved
 * on this machine. The host maps it to IDs, which the page-facing `DESKTOP_IPC` methods take.
 */
export const DesktopOpenRequestSchema = v.strictObject({
  kind: v.literal("desktop.open"),
  requestId: DesktopOpenRequestIdSchema,
  directory: physicalDirectory,
});
export type DesktopOpenRequest = v.InferOutput<typeof DesktopOpenRequestSchema>;

export const DesktopOpenRefusalSchema = v.picklist([
  /** The bytes are no single request of this contract. */
  "invalidRequest",
  /** The same request ID arrived earlier with another directory. */
  "requestIdConflict",
  /** The path is missing or names no directory on this machine. */
  "notDirectory",
  /** No accessible project of the local environment is rooted at or above the directory. */
  "unregistered",
  /** More than one accessible project matches the directory equally well. */
  "ambiguous",
  /** The host has no verified session with the local environment. */
  "environmentUnavailable",
  /** No work window of that environment accepted the project. */
  "windowUnavailable",
]);
export type DesktopOpenRefusal = v.InferOutput<typeof DesktopOpenRefusalSchema>;

export const DesktopOpenResultSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("opened"),
    requestId: DesktopOpenRequestIdSchema,
    environmentId: EnvironmentIdSchema,
    projectId: ProjectIdSchema,
  }),
  v.strictObject({
    kind: v.literal("refused"),
    /** Null when the request could not be read far enough to learn its ID. */
    requestId: v.nullable(DesktopOpenRequestIdSchema),
    reason: DesktopOpenRefusalSchema,
  }),
]);
export type DesktopOpenResult = v.InferOutput<typeof DesktopOpenResultSchema>;

export const desktopOpenSchemas = {
  DesktopOpenRequest: DesktopOpenRequestSchema,
  DesktopOpenResult: DesktopOpenResultSchema,
} as const;
