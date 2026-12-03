import * as v from "valibot";
import { PermissionModeSchema } from "./access";
import { AdapterFamilySchema } from "./executor-capabilities";
import { ChildModelSchema } from "./executor-tools";
import { ExecutorInstanceIdSchema, ObjectVersionSchema, ProjectIdSchema } from "./ids";

export const EXECUTOR_SETUP_MINOR = 15;

export const EXECUTOR_ENABLE_MINOR = 17;

export const EXECUTOR_EDIT_MINOR = 19;

const text = v.pipe(v.string(), v.minLength(1));
const time = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const hostPath = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(4096),
  v.regex(/^(?:\/|~(?:[\\/]|$)|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/),
  v.description("An absolute path on the host, or one starting with ~ for the host user's home."),
);
const programPath = v.union([
  hostPath,
  v.pipe(
    v.string(),
    v.maxLength(255),
    v.regex(/^(?!\.+$)[A-Za-z0-9._+-]+$/),
    v.description("A command name the host looks up on its PATH."),
  ),
]);

const variableName = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(256),
  v.regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
);
const variableValue = v.pipe(v.string(), v.maxLength(65_536));
const launchArguments = v.pipe(v.array(v.pipe(v.string(), v.maxLength(4096))), v.maxLength(64));
const endpointAddress = v.pipe(
  v.string(),
  v.maxLength(2048),
  v.url(),
  v.regex(/^(?:https?|wss?):\/\//),
);
const SignInWaySchema = v.picklist(["browser", "deviceCode"]);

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
export const ExecutorSettingsSchema = v.pipe(
  v.strictObject({
    home: v.pipe(
      v.nullable(text),
      v.description(
        "The configuration root the program runs with: the stored one, or the family default when none is stored. Null for families without one.",
      ),
    ),
    launch: v.pipe(
      v.array(v.string()),
      v.description("Launch arguments passed to the program as argv, never through a shell."),
    ),
    endpoint: v.nullable(text),
    takesEndpoint: v.pipe(
      v.boolean(),
      v.description("Whether the family can run against a server address instead of a program."),
    ),
    variables: v.pipe(
      v.array(
        v.strictObject({
          name: text,
          kind: v.picklist(["literal", "secret"]),
          value: v.nullable(v.string()),
        }),
      ),
      v.description(
        "Environment variables handed to the program. A secret's value is never sent: it is always null.",
      ),
    ),
    defaultModel: v.nullable(ChildModelSchema),
    hiddenModels: v.array(text),
    signInWays: v.pipe(
      v.array(SignInWaySchema),
      v.description(
        "The interactions executor.startLogin accepts for this instance, whatever the next step is.",
      ),
    ),
    advisedVersion: v.pipe(
      v.nullable(text),
      v.description(
        "The version to update to when an update is recommended but not required, otherwise null.",
      ),
    ),
    account: v.pipe(
      v.nullable(text),
      v.description(
        "The account the latest probe of the current configuration found signed in, when the program names one. Null for a reader who does not own the instance's credential or secret variables.",
      ),
    ),
  }),
  v.description("From protocol minor 19. How the instance is configured, for its settings page."),
);
export type ExecutorSettings = v.InferOutput<typeof ExecutorSettingsSchema>;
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
    settings: v.optional(ExecutorSettingsSchema),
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
    executable: v.nullable(programPath),
    configurationRoot: v.nullable(hostPath),
    displayName: v.nullable(v.pipe(text, v.maxLength(200))),
    ceiling: v.nullable(PermissionModeSchema),
    ownAccount: v.optional(
      v.pipe(
        v.boolean(),
        v.description(
          "From protocol minor 19. true gives the instance a fresh configuration root the environment allocates in its own state directory, so it signs in to an account of its own. Not combined with configurationRoot.",
        ),
      ),
    ),
    agentId: v.optional(
      v.pipe(
        text,
        v.description(
          "From protocol minor 19. For family acp: the agent profile whose launch command is resolved on this host. Not combined with executable or args.",
        ),
      ),
    ),
    args: v.optional(
      v.pipe(
        launchArguments,
        v.description(
          "From protocol minor 19. Launch arguments, passed as argv and never through a shell. For family acp with an explicit executable.",
        ),
      ),
    ),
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
const ChangeVariableSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("literal"), name: variableName, value: variableValue }),
  v.strictObject({
    kind: v.literal("secret"),
    name: variableName,
    value: v.nullable(v.pipe(variableValue, v.minLength(1))),
  }),
]);
export const ExecutorChangePayloadSchema = v.pipe(
  v.strictObject({
    instanceId: ExecutorInstanceIdSchema,
    expectedVersion: ObjectVersionSchema,
    displayName: v.optional(v.pipe(text, v.maxLength(200))),
    executable: v.optional(v.nullable(programPath)),
    configurationRoot: v.optional(v.nullable(hostPath)),
    args: v.optional(launchArguments),
    endpoint: v.optional(v.nullable(endpointAddress)),
    variables: v.optional(v.pipe(v.array(ChangeVariableSchema), v.maxLength(64))),
    defaultModel: v.optional(v.nullable(ChildModelSchema)),
    ceiling: v.optional(PermissionModeSchema),
    mode: v.optional(PermissionModeSchema),
    hiddenModels: v.optional(v.pipe(v.array(text), v.maxLength(512))),
  }),
  v.description(
    "From protocol minor 19. Changes only the fields present and answers executorConfigured with the new configuration version. executable null finds the program again; configurationRoot null returns to the family default; endpoint only for families that take one. variables replaces the whole list: a secret with a value stores it, a secret without one keeps the stored value. The starting mode is clamped to the ceiling. A change to the program, its configuration root, arguments, server address or variables is refused with executorRefused roundRunning while the instance runs a round, and starts a fresh check. Needs settings.change on the environment; expectedVersion is the listing's configurationVersion and a stale one is refused with idConflict.",
  ),
);
export const ExecutorRefusedSchema = v.pipe(
  v.strictObject({
    kind: v.literal("executorRefused"),
    reason: v.picklist([
      "reservedVariable",
      "duplicateVariable",
      "missingSecret",
      "unknownModel",
      "noEndpoint",
      "programNotFound",
      "unknownAgent",
      "roundRunning",
    ]),
    name: v.nullable(text),
  }),
  v.description(
    "From protocol minor 19. executor.change or executor.register was refused: reservedVariable names a variable the environment sets itself, duplicateVariable a name given twice, missingSecret a new secret without a value, unknownModel a model the catalogue does not list, noEndpoint a server address for a family that takes none, programNotFound a program that does not resolve, unknownAgent an ACP profile that does not exist, roundRunning a change to the running process while a round runs. name is the variable, model or agent concerned.",
  ),
);
export const ExecutorAddablePayloadSchema = v.pipe(
  v.strictObject({}),
  v.description(
    "From protocol minor 19. What can be added: every executor family this environment supports and every ACP agent profile it knows. Needs thread.view on the environment or on at least one project.",
  ),
);
const InstallSchema = v.nullable(v.strictObject({ command: v.nullable(text) }));
export const ExecutorAddableSchema = v.strictObject({
  kind: v.literal("executorAddable"),
  families: v.array(
    v.strictObject({
      family: AdapterFamilySchema,
      label: text,
      installed: v.boolean(),
      instances: count,
      ownAccount: v.pipe(
        v.boolean(),
        v.description(
          "Whether an instance can get a configuration root, and so an account, of its own.",
        ),
      ),
      install: InstallSchema,
    }),
  ),
  agents: v.array(
    v.strictObject({
      agentId: text,
      name: text,
      description: v.nullable(text),
      installed: v.boolean(),
      instances: count,
      install: InstallSchema,
    }),
  ),
});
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
