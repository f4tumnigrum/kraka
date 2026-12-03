import * as v from "valibot";
import { PermissionModeSchema } from "./access";
import { AdapterFamilySchema } from "./executor-capabilities";
import { ExecutorInstanceIdSchema, ObjectVersionSchema, ProjectIdSchema } from "./ids";

export const EXECUTOR_SETUP_MINOR = 15;

export const EXECUTOR_ENABLE_MINOR = 17;

const text = v.pipe(v.string(), v.minLength(1));
const time = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const absolute = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(4096),
  v.regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/),
);

const SetupReasonSchema = v.pipe(
  v.picklist([
    "notChecked",
    "disabled",
    "notInstalled",
    "didNotStart",
    "signedOut",
    "externalSignIn",
    "unexpectedAccount",
    "inconclusive",
    "noUsableModel",
    "versionTooOld",
    "didNotAnswer",
  ]),
  v.description(
    "Why a readiness layer is not yes: notChecked before the first probe, disabled while the instance is off, notInstalled when the program is missing, didNotStart when it would not start, signedOut, externalSignIn when the program signs in through a provider it does not report, unexpectedAccount after a sign-in to another account, inconclusive when the check gave no answer, noUsableModel, versionTooOld and didNotAnswer when the program started but failed the basic turn check.",
  ),
);
const SetupLayerSchema = v.strictObject({
  state: v.picklist(["yes", "no", "unknown"]),
  reason: v.nullable(SetupReasonSchema),
});
const VersionAdviceSchema = v.pipe(
  v.strictObject({
    kind: v.picklist(["tooOld", "unsupported", "updateRecommended"]),
    minimum: v.nullable(text),
  }),
  v.description(
    "tooOld: this version cannot run turns. unsupported: it may work but is older than the supported minimum. updateRecommended: it works and a newer recommended version exists. minimum is the version to reach.",
  ),
);
const NextStepSchema = v.pipe(
  v.variant("kind", [
    v.strictObject({ kind: v.literal("none") }),
    v.strictObject({ kind: v.literal("wait") }),
    v.strictObject({ kind: v.literal("enable") }),
    v.strictObject({ kind: v.literal("checkAgain") }),
    v.strictObject({ kind: v.literal("install"), command: v.nullable(text) }),
    v.strictObject({ kind: v.literal("signIn"), command: text, inProgram: v.nullable(text) }),
    v.strictObject({
      kind: v.literal("signInHere"),
      interactions: v.array(v.picklist(["browser", "deviceCode"])),
      command: v.nullable(text),
      inProgram: v.nullable(text),
    }),
    v.strictObject({
      kind: v.literal("update"),
      command: v.nullable(text),
      minimum: v.nullable(text),
    }),
  ]),
  v.description(
    "What the person does next, as data the interface words itself. Commands are fixed terminal commands of the executor family: run command in a terminal, then type inProgram inside the program when it is not null. signInHere means executor.startLogin can sign in from the interface with one of the interactions; command is the terminal alternative. wait means a check is running or has not run yet, enable means the instance is disabled and checkAgain means the last check was inconclusive.",
  ),
);
export const ExecutorSetupSchema = v.pipe(
  v.strictObject({
    origin: v.picklist(["discovered", "configured"]),
    executable: v.nullable(text),
    programVersion: v.nullable(text),
    status: v.strictObject({
      installed: SetupLayerSchema,
      authenticated: SetupLayerSchema,
      models: SetupLayerSchema,
    }),
    versionAdvice: v.nullable(VersionAdviceSchema),
    nextStep: NextStepSchema,
    checking: v.boolean(),
  }),
  v.description(
    "From protocol minor 15. discovered instances were registered by the environment itself; configured ones by a person. checking is true while a probe of the instance runs.",
  ),
);
export type ExecutorSetup = v.InferOutput<typeof ExecutorSetupSchema>;
export type ExecutorNextStep = ExecutorSetup["nextStep"];

export const ExecutorRecheckPayloadSchema = v.pipe(
  v.strictObject({ instanceId: v.nullable(ExecutorInstanceIdSchema) }),
  v.description(
    "From protocol minor 15. Runs the cheap readiness check of one instance, or of every instance and the program discovery when null, and the full probe only for instances whose program, sign-in files or configuration changed, or that are not ready. Needs thread.view on the environment or on at least one project. A connection may ask about once every 5 seconds; a faster request is answered with started false and retryAfter.",
  ),
);
export const ExecutorRecheckSchema = v.strictObject({
  kind: v.literal("executorRecheck"),
  started: v.boolean(),
  probing: v.array(ExecutorInstanceIdSchema),
  retryAfter: v.pipe(
    v.nullable(time),
    v.description("Milliseconds to wait when the request was refused for asking too often."),
  ),
});
export const ExecutorRegisterPayloadSchema = v.pipe(
  v.strictObject({
    family: AdapterFamilySchema,
    executable: v.nullable(absolute),
    configurationRoot: v.nullable(absolute),
    displayName: v.nullable(v.pipe(text, v.maxLength(200))),
    ceiling: v.nullable(PermissionModeSchema),
  }),
  v.description(
    "From protocol minor 15. Registers an executor with the environment's defaults: the program found on the host PATH or in the family's install locations unless executable names one, the family's configuration root and history root, ceiling edits and enabled. An existing instance of the same program and configuration root is returned with created false instead of a second one. Needs settings.change on the environment.",
  ),
);
export const ExecutorRegisteredSchema = v.strictObject({
  kind: v.literal("executorRegistered"),
  instanceId: ExecutorInstanceIdSchema,
  version: ObjectVersionSchema,
  created: v.boolean(),
  executable: text,
  configurationRoot: v.nullable(text),
});
export const ExecutorForgetPayloadSchema = v.pipe(
  v.strictObject({ instanceId: ExecutorInstanceIdSchema, expectedVersion: ObjectVersionSchema }),
  v.description(
    "From protocol minor 15. Removes the instance and remembers its family and configuration root so discovery does not register it again; executor.register of the same family and root clears that memory. Refused with invalidState while the instance has an unfinished turn. Needs settings.change on the environment.",
  ),
);
export const ExecutorSetEnabledPayloadSchema = v.pipe(
  v.strictObject({
    instanceId: ExecutorInstanceIdSchema,
    enabled: v.boolean(),
    expectedVersion: ObjectVersionSchema,
  }),
  v.description(
    "From protocol minor 17. Turns an instance on or off and answers executorConfigured with the new configuration version; an unchanged value is accepted without a new version. Needs settings.change on the environment, so a paired device is refused. A disabled instance refuses thread.start with executorDisabled while the rounds it is running finish; discovery and executor.register leave it disabled. expectedVersion is the listing's configurationVersion; a stale one is refused with idConflict.",
  ),
);
export const ExecutorDisabledSchema = v.pipe(
  v.strictObject({ kind: v.literal("executorDisabled"), instanceId: ExecutorInstanceIdSchema }),
  v.description(
    "From protocol minor 17. thread.start named an instance the owner turned off. Older sessions receive invalidState instead.",
  ),
);
export const ExecutorForgottenSchema = v.strictObject({
  kind: v.literal("executorForgotten"),
  instanceId: ExecutorInstanceIdSchema,
});
export const RecentFoldersPayloadSchema = v.pipe(
  v.strictObject({ limit: v.optional(v.pipe(count, v.minValue(1), v.maxValue(100))) }),
  v.description(
    "From protocol minor 15. Needs thread.view on the environment, like host.places. limit defaults to 20.",
  ),
);
const RecentFolderSchema = v.strictObject({
  path: text,
  lastUsedAt: time,
  conversations: count,
  families: v.array(AdapterFamilySchema),
  projectId: v.nullable(ProjectIdSchema),
  exists: v.boolean(),
  git: v.boolean(),
});
export type RecentFolder = v.InferOutput<typeof RecentFolderSchema>;
export const RecentFoldersSchema = v.pipe(
  v.strictObject({
    kind: v.literal("recentFolders"),
    folders: v.array(RecentFolderSchema),
    complete: v.boolean(),
  }),
  v.description(
    "Folders the executors' own history records as conversation working directories, most recent first. A folder that no longer exists is listed with exists false; temporary directories and the environment's private state are left out. complete is false when the scan stopped at its time or file budget.",
  ),
);
