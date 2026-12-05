import * as v from "valibot";
import { EnvironmentIdSchema, ProjectIdSchema } from "./ids";

export const DESKTOP_OPEN_LIMITS = {
  maxMessageBytes: 65_536,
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

const physicalDirectory = v.pipe(
  v.string(),
  v.maxLength(32_767),
  v.regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/),
);

export const DesktopOpenRequestSchema = v.strictObject({
  kind: v.literal("desktop.open"),
  requestId: DesktopOpenRequestIdSchema,
  directory: physicalDirectory,
});
export type DesktopOpenRequest = v.InferOutput<typeof DesktopOpenRequestSchema>;

export const DesktopOpenRefusalSchema = v.picklist([
  "invalidRequest",
  "requestIdConflict",
  "notDirectory",
  "unregistered",
  "ambiguous",
  "environmentUnavailable",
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
    requestId: v.nullable(DesktopOpenRequestIdSchema),
    reason: DesktopOpenRefusalSchema,
  }),
]);
export type DesktopOpenResult = v.InferOutput<typeof DesktopOpenResultSchema>;

export const desktopOpenSchemas = {
  DesktopOpenRequest: DesktopOpenRequestSchema,
  DesktopOpenResult: DesktopOpenResultSchema,
} as const;
