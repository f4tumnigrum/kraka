import {
  type Catalog,
  type ExecutorDetail,
  type ExecutorInstance,
  type ExecutorReadiness,
  type NextStep,
  Refusal,
  type SignInState,
  plainDetail,
  readyReadiness,
  signInStarting,
} from "@kraka/interface-core";
import { Store } from "../lib/store";
import type { ExecutorsClient, SignInFlow } from "../platform/contract";
import type { SampleExecutors } from "./sample-flags";
import type { Timers } from "./sample-thread";

const signedOut = (step: NextStep): ExecutorReadiness => ({
  ...readyReadiness,
  state: "signedOut",
  step,
  checkedAt: Date.now() - 4 * 60_000,
});

const details: Readonly<Record<string, Partial<ExecutorDetail>>> = {
  "claude-code": {
    program: "/Users/ada/.local/bin/claude",
    version: "2.4.1",
    account: "ada@example.com",
  },
  codex: { program: "/opt/homebrew/bin/codex", version: "0.98.0", account: "ada@example.com" },
  opencode: { program: "/opt/homebrew/bin/opencode", version: "1.3.2", source: "added" },
  pi: { program: "/Users/ada/.npm-global/bin/pi", version: "0.41.0" },
  acp: { program: "/opt/homebrew/bin/gemini", version: "0.19.4", source: "added" },
};

function withDetail(instance: ExecutorInstance): ExecutorInstance {
  return {
    ...instance,
    detail: {
      ...plainDetail,
      canDisable: true,
      canForget: true,
      ...details[instance.family],
    },
  };
}

function extras(): readonly ExecutorInstance[] {
  const base = {
    enabled: true,
    signedIn: "unknown",
    ceiling: "edits",
    mode: "ask",
    models: [],
    capabilities: [],
  } as const;
  return [
    {
      ...base,
      id: "exe_sample_antigravity",
      family: "antigravity",
      name: "Antigravity",
      readiness: {
        ...readyReadiness,
        state: "updateNeeded",
        step: { kind: "update", command: "npm install -g @google/antigravity", version: "1.2.0" },
        checkedAt: Date.now() - 2 * 3_600_000,
      },
      detail: {
        ...plainDetail,
        program: "/opt/homebrew/bin/antigravity",
        version: "1.0.4",
        canForget: true,
        canDisable: true,
      },
    },
    {
      ...base,
      id: "exe_sample_qwen",
      family: "acp",
      name: "Qwen Code",
      readiness: {
        ...readyReadiness,
        state: "missing",
        step: { kind: "install", command: "npm install -g @qwen-code/qwen-code", url: null },
        checkedAt: Date.now() - 86_400_000,
      },
      detail: {
        ...plainDetail,
        source: "added",
        program: "/Users/ada/.npm-global/bin/qwen",
        canForget: true,
        canDisable: true,
      },
    },
    {
      ...base,
      id: "exe_sample_goose",
      family: "acp",
      name: "Goose",
      readiness: {
        ...readyReadiness,
        state: "missing",
        step: { kind: "install", command: "brew install block-goose-cli", url: null },
        wasReady: false,
      },
      detail: plainDetail,
    },
  ];
}

export function sampleExecutorSetup(
  executors: readonly ExecutorInstance[],
  mode: SampleExecutors,
): readonly ExecutorInstance[] {
  const listed = executors.map(withDetail);
  if (mode === "ready") return listed;
  const fixed = listed.map((instance): ExecutorInstance => {
    if (instance.family === "pi") {
      return {
        ...instance,
        signedIn: "no",
        readiness: signedOut({ kind: "signIn", command: "pi", inProgram: "/login", fromApp: true }),
      };
    }
    if (mode === "mixed") return instance;
    switch (instance.family) {
      case "claude-code":
        return {
          ...instance,
          signedIn: "no",
          readiness: signedOut({
            kind: "signIn",
            command: "claude",
            inProgram: "/login",
            fromApp: true,
          }),
        };
      case "codex":
        return {
          ...instance,
          signedIn: "no",
          readiness: signedOut({
            kind: "signIn",
            command: "codex login",
            inProgram: null,
            fromApp: true,
          }),
        };
      case "opencode":
        return {
          ...instance,
          readiness: {
            ...readyReadiness,
            state: "missing",
            step: { kind: "install", command: "npm install -g opencode-ai", url: null },
          },
        };
      default:
        return {
          ...instance,
          readiness: {
            ...readyReadiness,
            state: "updateNeeded",
            step: { kind: "update", command: "npm install -g @google/gemini-cli", version: "0.21" },
          },
        };
    }
  });
  return [...fixed, ...extras()];
}

export function sampleExecutorsClient(
  catalog: Store<Catalog>,
  timers: Timers,
  interaction: "browser" | "deviceCode",
): ExecutorsClient {
  const change = (instanceId: string, patch: (held: ExecutorInstance) => ExecutorInstance) => {
    const current = catalog.get();
    catalog.set({
      ...current,
      executors: current.executors.map((held) => (held.id === instanceId ? patch(held) : held)),
    });
  };
  const known = (instanceId: string): ExecutorInstance => {
    const found = catalog.get().executors.find((held) => held.id === instanceId);
    if (found === undefined) throw new Refusal("err.binding.executor_unavailable");
    return found;
  };
  return {
    recheck: (instanceIds) => {
      for (const id of instanceIds)
        change(id, (held) => ({ ...held, readiness: { ...held.readiness, checking: true } }));
      return new Promise((resolve) => {
        timers.set(() => {
          for (const id of instanceIds)
            change(id, (held) => ({
              ...held,
              readiness:
                held.readiness.state === "updateNeeded"
                  ? { ...readyReadiness, checkedAt: Date.now() }
                  : { ...held.readiness, checking: false, checkedAt: Date.now() },
            }));
          resolve();
        }, 900);
      });
    },
    signIn: (instanceId): SignInFlow => {
      known(instanceId);
      const state = new Store<SignInState>(signInStarting);
      const handles: unknown[] = [];
      const at = (ms: number, run: () => void) => {
        handles.push(timers.set(run, ms));
      };
      at(700, () => {
        state.set({
          ...signInStarting,
          phase: "open",
          url:
            interaction === "deviceCode"
              ? "https://auth.example.com/device"
              : "https://auth.example.com/oauth/authorize?client=kraka&state=4f2a",
          code: interaction === "deviceCode" ? "KQ4M-7TXD" : null,
          expiresAt: Date.now() + 15 * 60_000,
        });
      });
      at(9_000, () => {
        state.set({ ...state.get(), phase: "verifying" });
      });
      at(10_400, () => {
        state.set({ ...state.get(), phase: "done" });
        change(instanceId, (held) => ({
          ...held,
          signedIn: "yes",
          readiness: { ...readyReadiness, checkedAt: Date.now() },
        }));
      });
      return {
        state,
        cancel: () => {
          for (const handle of handles) timers.clear(handle);
          state.set({ ...state.get(), phase: "cancelled" });
        },
      };
    },
    setEnabled: async (instanceId, enabled) => {
      known(instanceId);
      change(instanceId, (held) => ({
        ...held,
        enabled,
        readiness: enabled
          ? { ...readyReadiness, checkedAt: Date.now() }
          : { ...held.readiness, state: "disabled", step: { kind: "enable" } },
      }));
    },
    forget: async (instanceId) => {
      known(instanceId);
      const current = catalog.get();
      catalog.set({
        ...current,
        executors: current.executors.filter((held) => held.id !== instanceId),
      });
    },
  };
}
