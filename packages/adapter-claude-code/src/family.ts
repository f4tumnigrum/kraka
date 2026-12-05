import { join } from "node:path";
import {
  bindExecutorAdapter,
  type ExecutorFamily,
  type FamilyProbe,
  type ProbeScope,
  commonProgramLocations,
  type ExecutorSetup,
} from "@kraka/environment";
import { AttemptIdSchema, canonicalJson } from "@kraka/protocol";
import * as v from "valibot";
import { createClaudeCodeAdapter, type ClaudeLaunch } from "./adapter";
import { claudeSpares, closeClaudeSpares } from "./claude-spares";
import {
  claudeAccountKey,
  claudeModelRows,
  claudeOptionsOffered,
  claudeSignIn,
} from "./instance-services";
import { within } from "./session";
import sdk from "../node_modules/@anthropic-ai/claude-agent-sdk/package.json";

const claudeSignInReason = {
  yes: null,
  no: "Claude reports no signed-in account for this configuration",
  unknown: "Claude signs in through an external provider that it does not report",
} as const;

const claudeCodeSetup: ExecutorSetup = {
  label: "Claude Code",
  command: "claude",
  installLocations: (home) => [
    join(home, ".local", "bin", "claude"),
    join(home, ".claude", "local", "claude"),
    ...commonProgramLocations(home, "claude"),
  ],
  configurationRoot: {
    variable: "CLAUDE_CONFIG_DIR",
    fallback: (home) => join(home, ".claude"),
    stored: "whenNamed",
  },
  historyRoot: null,
  markers: (root, named, home) => [
    join(root, ".credentials.json"),
    named ? join(root, ".claude.json") : join(home, ".claude.json"),
    join(root, "settings.json"),
  ],
  history: { layout: "folderPerProject", directory: (root) => join(root, "projects") },
  install: "curl -fsSL https://claude.ai/install.sh | bash",
  signIn: { command: "claude", inProgram: "/login" },
  loginInteractions: [],
  update: "claude update",
  supportedVersion: null,
  recommendedVersion: sdk.claudeCodeVersion,
};
export const claudeCodeFamily: ExecutorFamily = {
  family: "claude-code",
  setup: claudeCodeSetup,
  traits: {
    sessionPolicy: "reported",
    storedText: "final",
    failureText: "nativeReason",
    publishesPermissionChange: false,
  },
  supports: (reg) => reg.driver.endpoint === null,
  async probe(reg, cwd, variables, scope) {
    scope?.onClose?.(closeClaudeSpares);
    const environment = {
      ...variables,
      ...(reg.driver.configurationRoot ? { CLAUDE_CONFIG_DIR: reg.driver.configurationRoot } : {}),
    };
    const instance = { family: "claude-code" as const, instanceId: reg.instanceId };
    async function discover(place: string, refreshing?: ProbeScope): Promise<FamilyProbe> {
      refreshing?.onClose?.(closeClaudeSpares);
      const now = Date.now(),
        launch: ClaudeLaunch = {
          executable: reg.driver.executable ?? "claude",
          instanceId: reg.instanceId,
          environment,
          capabilityVersion: now,
          workingDirectory: place,
          model: reg.model?.id ?? null,
        };
      const adapter = createClaudeCodeAdapter(launch);
      const declaration = await adapter.capabilities(instance);
      if (declaration.kind !== "ok") throw Error("Missing Claude declaration");
      let verifiedCli: { executable: string; version: string } | undefined;
      let binaryVersion: string | null = null,
        sdkVersion: string | null = null;
      let models: FamilyProbe["models"] = null,
        quotaAccount: string | null = null,
        accountName: string | null = null,
        signIn: ReturnType<typeof claudeSignIn> | null = null;
      const ready = { state: "yes", verifiedAt: now } as const;
      const d = declaration.value;
      d.readiness = { ...d.readiness, configured: ready };
      const configModel = reg.model ?? { id: "default", options: {} };
      const opened = await adapter.open({
        instance,
        attemptId: v.parse(AttemptIdSchema, crypto.randomUUID()),
        resume: null,
        setup: {
          workingDirectory: place,
          additionalDirectories: [],
          environment,
          model: configModel,
          permission: reg.permission,
        },
      });
      if (opened.kind === "ok") {
        const session = opened.value;
        try {
          sdkVersion = session.handle.sdkVersion;
          d.readiness = { ...d.readiness, installed: ready };
          const info = await within(session.handle.connection.initializationResult(), 10000);
          binaryVersion = info.claude_code_version ?? session.handle.cliVersion;
          if (binaryVersion !== null)
            verifiedCli = { executable: session.handle.executable, version: binaryVersion };
          launch.commands = info.commands.map((command) => command.name);
          const advertised = await createClaudeCodeAdapter(launch).capabilities(instance);
          if (advertised.kind === "ok") d.matrix = advertised.value.matrix;
          const rows = claudeModelRows(info.models, reg.model?.id ?? null);
          quotaAccount = claudeAccountKey(info.account);
          accountName = info.account.email ?? null;
          models = { checkedAt: now, models: rows };
          signIn = claudeSignIn(info.account);
          const model = rows.some((m) => !reg.model || m.id === reg.model.id);
          d.readiness = {
            ...d.readiness,
            authenticated: { state: signIn, verifiedAt: now },
            model: model ? ready : d.readiness.model,
            operation: ready,
          };
        } catch {
        } finally {
          await adapter.close(session, "finished");
        }
      }
      const shape = (spot: string): FamilyProbe => ({
        declaration: d,
        binaryVersion,
        models,
        compatibilityAdvisory: null,
        versionAdvisory: sdkVersion ? "Claude Agent SDK " + sdkVersion : null,
        authenticationReason: signIn ? claudeSignInReason[signIn] : null,
        canStartWithUnknownAccountAndModel: signIn === "unknown",
        quotaAccount: signIn === "yes" ? quotaAccount : null,
        accountName: signIn === "yes" ? accountName : null,
        retryAt: now + 60000,
        bindingContext: canonicalJson({
          instance: reg.instanceId,
          credential: reg.credential,
          cwd: spot,
          configurationRoot: reg.driver.configurationRoot,
          historyRoot: reg.driver.historyRoot,
        }),
        selectModel(request) {
          const selected =
            request ??
            reg.model ??
            (models?.models[0] ? { id: models.models[0].id, options: {} } : null);
          const row = selected && models?.models.find((m) => m.id === selected.id);
          return selected && row && claudeOptionsOffered(selected.options, row.options)
            ? selected
            : null;
        },
        refresh: (refreshing) => discover(spot, refreshing),
        at: shape,
        warm: (setup) =>
          createClaudeCodeAdapter({
            ...launch,
            workingDirectory: spot,
            spares: claudeSpares,
            ...(verifiedCli && { verifiedCli }),
          }).warm(instance, setup),
        driver: (previousEpoch) =>
          bindExecutorAdapter(
            instance,
            createClaudeCodeAdapter({
              ...launch,
              workingDirectory: spot,
              previousEpoch,
              spares: claudeSpares,
              ...(verifiedCli && { verifiedCli }),
            }),
            (h, setup) => ({
              processId: () => h.processId,
              requestOpen: (id) => !h.closed && !h.failure && h.approvals.pending.has(id),
              interrupted: () => ({
                reason: h.failure?.kind ?? "unsafeToRetry",
                message: "Claude SDK stream ended before the matched root",
              }),
              update(p, ids) {
                if (p.kind === "roundStarted" && h.init)
                  return {
                    kind: "round.started",
                    ...ids,
                    nativeSessionId: h.binding.nativeSessionId,
                    nativeRootTurnId: p.nativeRootTurnId,
                    startedAt: p.at,
                    selectedMode: setup.permission.selected,
                    effectiveMode: setup.permission.selected,
                    enforcement: "native",
                    supportedModes: ["ask", "edits", "open"],
                  };
                if (p.kind !== "toolActivity" || p.parentCallId !== undefined) return null;
                if (
                  p.phase === "started" &&
                  p.input &&
                  typeof p.input === "object" &&
                  "command" in p.input &&
                  typeof p.input.command === "string"
                )
                  return {
                    kind: "tool.started",
                    ...ids,
                    callId: p.callId,
                    command: p.input.command,
                  };
                if (
                  p.phase === "ended" &&
                  p.output &&
                  typeof p.output === "object" &&
                  "text" in p.output &&
                  typeof p.output.text === "string"
                )
                  return {
                    kind: "tool.ended",
                    ...ids,
                    callId: p.callId,
                    output: p.output.text,
                    exitCode: null,
                  };
                return null;
              },
            }),
          ),
      });
      return shape(place);
    }
    return discover(cwd);
  },
};
