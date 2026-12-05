import { isAbsolute, join } from "node:path";
import {
  bindExecutorAdapter,
  type ExecutorFamily,
  type FamilyProbe,
  commonProgramLocations,
  type ExecutorSetup,
} from "@kraka/environment";
import { canonicalJson } from "@kraka/protocol";
import { createPiAdapter, type PiShared } from "./adapter";
import { piMinimumVersion, piVerifiedVersion, probePi, type PiProbe } from "./discovery";
import type { PiLaunch } from "./launch";

const piSetup: ExecutorSetup = {
  label: "Pi",
  command: "pi",
  installLocations: (home) => [
    join(home, ".pi", "agent", "bin", "pi"),
    ...commonProgramLocations(home, "pi"),
  ],
  configurationRoot: {
    variable: "PI_CODING_AGENT_DIR",
    fallback: (home) => join(home, ".pi", "agent"),
    stored: "always",
  },
  historyRoot: {
    variable: "PI_CODING_AGENT_SESSION_DIR",
    fallback: (root) => join(root, "sessions"),
  },
  markers: (root) => [
    join(root, "auth.json"),
    join(root, "settings.json"),
    join(root, "models.json"),
  ],
  history: {
    layout: "folderPerProject",
    directory: (root, history) => history ?? join(root, "sessions"),
  },
  install: "curl -fsSL https://pi.dev/install.sh | sh",
  signIn: { command: "pi auth login", inProgram: "/login" },
  loginInteractions: [],
  update: {
    npm: "npm install -g --ignore-scripts @earendil-works/pi-coding-agent@latest",
    bun: "bun add -g @earendil-works/pi-coding-agent@latest",
    homebrew: "brew upgrade pi-coding-agent",
    standalone: "pi update",
  },
  supportedVersion: piMinimumVersion,
  recommendedVersion: piVerifiedVersion,
};
export const piFamily: ExecutorFamily = {
  family: "pi",
  setup: piSetup,
  traits: {
    sessionPolicy: "reported",
    storedText: "final",
    failureText: "nativeReason",
    publishesPermissionChange: false,
  },
  supports: (reg) =>
    reg.driver.endpoint === null &&
    !!reg.driver.configurationRoot &&
    isAbsolute(reg.driver.configurationRoot) &&
    !!reg.driver.historyRoot &&
    isAbsolute(reg.driver.historyRoot),
  async probe(reg, cwd, env) {
    const { configurationRoot, historyRoot } = reg.driver;
    if (!configurationRoot || !historyRoot) throw Error("Pi needs account and session directories");
    const executable = reg.driver.executable ?? "pi";
    const launch: PiLaunch = {
      executable:
        Bun.which(executable, { cwd, PATH: env.PATH ?? process.env.PATH ?? "" }) ?? executable,
      accountDirectory: configurationRoot,
      sessionDirectory: historyRoot,
      cwd,
      env,
      toolPolicy: "builtin",
    };
    const instance = { family: "pi" as const, instanceId: reg.instanceId };
    const shared: PiShared = { closing: new Set() };
    async function discover(previous?: PiProbe): Promise<FamilyProbe> {
      const probe = await probePi(launch, reg.permission, reg.model?.id ?? null, previous);
      const view = (
        handle: import("./session").PiSessionHandle,
        setup: import("@kraka/environment").SessionSetup,
      ) => ({
        processId: () => handle.process.rpc.child.pid ?? null,
        requestOpen: (id: import("@kraka/protocol").NativeRequestId) => handle.hasCallback(id),
        update(
          p: import("@kraka/environment").AdapterEventPayload,
          target: Parameters<
            NonNullable<import("@kraka/environment").ExecutorSession["view"]["update"]>
          >[1],
        ) {
          if (p.kind !== "roundStarted") return null;
          return {
            kind: "round.started" as const,
            ...target,
            startedAt: p.at,
            nativeSessionId: handle.nativeSessionId,
            nativeRootTurnId: p.nativeRootTurnId,
            selectedMode: setup.permission.selected,
            effectiveMode: setup.permission.selected,
            supportedModes: (["ask", "edits", "open"] as const).filter((m) =>
              probe.declaration.permission.modes.includes(m),
            ),
            enforcement: "adapter" as const,
          };
        },
      });
      const { account, ...published } = probe;
      const live = (keepModel: boolean, epoch: number) =>
        bindExecutorAdapter(
          instance,
          createPiAdapter(instance, launch, probe, epoch, { keepModel, shared }),
          view,
        );
      return {
        ...published,
        ...(account
          ? {
              sessionTransition: {
                account,
                continuationKey: canonicalJson([historyRoot, configurationRoot]),
                handoff: false,
                modelChange: "now" as const,
                hasLive: (binding) =>
                  binding.family === "pi" &&
                  binding.instanceId === instance.instanceId &&
                  binding.nativeSessionId !== null,
                async live(binding, attemptId) {
                  if (binding.family !== "pi" || binding.instanceId !== instance.instanceId)
                    return null;
                  const model = probe.models?.models.find((m) => m.isDefault);
                  const opened = await live(true, binding.epoch).open(
                    binding.nativeSessionId,
                    attemptId,
                    {
                      workingDirectory: cwd,
                      additionalDirectories: [],
                      environment: {},
                      model: { id: model?.id ?? "", options: {} },
                      permission: reg.permission,
                    },
                  );
                  return opened.kind === "ok" ? opened.value : null;
                },
              },
            }
          : {}),
        versionAdvisory: null,
        retryAt: Date.now() + 60_000,
        bindingContext: canonicalJson({
          instance,
          credential: reg.credential,
          executable: launch.executable,
          cwd,
          configurationRoot,
          historyRoot,
        }),
        refresh: () => discover(probe),
        selectModel(selection) {
          const model = selection
            ? probe.models?.models.find((m) => m.id === selection.id)
            : probe.models?.models.find((m) => m.isDefault);
          if (!model) return null;
          const options = selection?.options ?? {};
          for (const [key, value] of Object.entries(options)) {
            const option = model.options[key];
            if (
              option?.kind !== "enum" ||
              typeof value !== "string" ||
              !option.values.includes(value)
            )
              return null;
          }
          return { id: model.id, options };
        },
        driver: (epoch) => live(false, epoch),
      };
    }
    return discover();
  },
};
