import { join } from "node:path";
import {
  bindExecutorAdapter,
  type ExecutorFamily,
  type FamilyProbe,
  commonProgramLocations,
  type ExecutorSetup,
} from "@kraka/environment";
import { canonicalJson } from "@kraka/protocol";
import * as v from "valibot";
import { createCodexAdapter } from "./adapter";
import { probeCodex, selectedModel, type CodexProbe } from "./discovery";

const codexSetup: ExecutorSetup = {
  label: "Codex",
  command: "codex",
  installLocations: (home) => commonProgramLocations(home, "codex"),
  configurationRoot: {
    variable: "CODEX_HOME",
    fallback: (home) => join(home, ".codex"),
    stored: "whenNamed",
  },
  historyRoot: null,
  markers: (root) => [join(root, "auth.json"), join(root, "config.toml")],
  history: { layout: "dated", directory: (root) => join(root, "sessions") },
  install: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
  signIn: { command: "codex login", inProgram: null },
  loginInteractions: ["browser", "deviceCode"],
  update: {
    npm: "npm install -g @openai/codex@latest",
    homebrew: "brew upgrade --cask codex",
    bun: "bun add -g @openai/codex@latest",
    standalone: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
  },
  supportedVersion: "0.156.0",
  recommendedVersion: "0.159.0",
};
export const codexFamily: ExecutorFamily = {
  family: "codex",
  setup: codexSetup,
  traits: {
    sessionPolicy: "reported",
    storedText: "final",
    failureText: "nativeReason",
    publishesPermissionChange: true,
  },
  supports: (reg) => reg.driver.endpoint === null && !reg.driver.args?.length,
  async probe(reg, cwd, env, scope) {
    const executable = reg.driver.executable ?? "codex";
    if (reg.driver.configurationRoot) env.CODEX_HOME = reg.driver.configurationRoot;
    const launch = {
      executable:
        Bun.which(executable, { cwd, PATH: env.PATH ?? process.env.PATH ?? "" }) ?? executable,
      cwd,
      env,
    };
    const instance = { family: "codex" as const, instanceId: reg.instanceId };
    async function discover(previous?: CodexProbe, check = scope): Promise<FamilyProbe> {
      const probe = await probeCodex(
        reg,
        launch,
        previous,
        check?.now,
        check?.authorize,
        check?.expectedAccount,
        check?.verifiedCatalog,
      );
      return {
        ...probe,
        ...(probe.accountContext
          ? {
              sessionTransition: {
                account: probe.accountContext,
                continuationKey: canonicalJson([
                  reg.driver.historyRoot,
                  probe.nativeHome,
                  reg.driver.configurationRoot,
                ]),
                handoff: false,
                modelChange: null,
              },
            }
          : {}),
        bindingContext: canonicalJson({
          instance: reg.instanceId,
          credential: reg.credential,
          account: probe.accountContext,
          historyRoot: reg.driver.historyRoot,
          nativeHome: probe.nativeHome,
          configurationRoot: reg.driver.configurationRoot,
          cwd,
        }),
        selectModel: (model) => selectedModel(probe.models, model),
        refresh: (next) => discover(probe, next),
        driver: (epoch) =>
          bindExecutorAdapter(
            instance,
            createCodexAdapter(instance, launch, probe, epoch, check?.now),
            (handle, setup) => ({
              processId: () => handle.rpc.child.pid,
              childIdentity: () => handle.owner?.identity ?? null,
              requestOpen: (id) => !handle.lost && !handle.closed && handle.callbacks.has(id),
              interrupted() {
                const child = handle.rpc.child;
                return child.exitCode !== null || child.signalCode !== null
                  ? {
                      reason: "unexpectedExit",
                      message: "Codex process exited before a verified root end",
                    }
                  : {
                      reason: "unsafeToRetry",
                      message: "Codex delivery outcome could not be confirmed",
                    };
              },
              update(p, ids) {
                if (p.kind === "roundStarted")
                  return {
                    kind: "round.started",
                    ...ids,
                    nativeSessionId: handle.nativeSessionId,
                    nativeRootTurnId: p.nativeRootTurnId,
                    startedAt: p.at,
                    selectedMode: setup.permission.selected,
                    effectiveMode: setup.permission.selected,
                    effectivePolicy: handle.policy,
                    supportedModes: [setup.permission.selected],
                    enforcement: "native",
                  };
                if (p.kind !== "toolActivity" || p.tool?.hint !== "command") return null;
                const callId = p.callId;
                if (p.phase === "started") {
                  const input = v.safeParse(v.object({ command: v.string() }), p.input);
                  return input.success
                    ? { kind: "tool.started", ...ids, callId, command: input.output.command }
                    : null;
                }
                if (p.phase === "progress") {
                  const output = v.safeParse(v.object({ text: v.string() }), p.output);
                  return output.success
                    ? { kind: "tool.output", ...ids, callId, text: output.output.text }
                    : null;
                }
                const output = v.safeParse(
                  v.object({ text: v.nullable(v.string()), exitCode: v.nullable(v.number()) }),
                  p.output,
                );
                return output.success
                  ? {
                      kind: "tool.ended",
                      ...ids,
                      callId,
                      output: output.output.text,
                      exitCode: output.output.exitCode,
                    }
                  : null;
              },
            }),
          ),
      };
    }
    return discover();
  },
};
