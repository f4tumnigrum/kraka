import {
  type AdapterFamily,
  type AddableExecutor,
  type Catalog,
  type ExecutorDetail,
  type ExecutorInstance,
  type ExecutorReadiness,
  type NextStep,
  Refusal,
  type SignInState,
  modeChoices,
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
    home: "/Users/ada/.claude",
    advisedVersion: "2.5.0",
  },
  codex: {
    program: "/opt/homebrew/bin/codex",
    version: "0.98.0",
    account: "ada@example.com",
    home: "/Users/ada/.codex",
    signInWays: ["browser", "deviceCode"],
    variables: [
      { name: "OPENAI_BASE_URL", value: "https://gateway.example.com/v1", secret: false },
      { name: "OPENAI_API_KEY", value: null, secret: true },
    ],
  },
  opencode: {
    program: "/opt/homebrew/bin/opencode",
    version: "1.3.2",
    source: "added",
    home: "/Users/ada/.config/opencode",
    takesEndpoint: true,
    signInWays: ["browser"],
  },
  pi: { program: "/Users/ada/.npm-global/bin/pi", version: "0.41.0", home: "/Users/ada/.pi/agent" },
  acp: {
    program: "/opt/homebrew/bin/gemini",
    version: "0.19.4",
    source: "added",
    launch: ["--acp"],
  },
};

function withDetail(instance: ExecutorInstance): ExecutorInstance {
  return {
    ...instance,
    detail: {
      ...plainDetail,
      canDisable: true,
      canForget: true,
      canEdit: true,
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
        step: {
          kind: "update",
          command: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
          version: "1.5.23",
        },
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
            step: {
              kind: "install",
              command: "curl -fsSL https://opencode.ai/v2/install | bash",
              url: null,
            },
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
    signIn: (instanceId, way): SignInFlow => {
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
            (way ?? interaction) === "deviceCode"
              ? "https://auth.example.com/device"
              : "https://auth.example.com/oauth/authorize?client=kraka&state=4f2a",
          code: (way ?? interaction) === "deviceCode" ? "KQ4M-7TXD" : null,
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
    change: async (instanceId, patch) => {
      known(instanceId);
      await new Promise<void>((resolve) => {
        timers.set(resolve, 260);
      });
      if (patch.program !== undefined && patch.program?.includes("missing") === true)
        throw new Refusal("err.generic.final");
      change(instanceId, (held) => ({
        ...held,
        name: patch.name ?? held.name,
        ceiling: patch.ceiling ?? held.ceiling,
        mode: modeChoices(patch.ceiling ?? held.ceiling).includes(patch.mode ?? held.mode)
          ? (patch.mode ?? held.mode)
          : "ask",
        detail: {
          ...held.detail,
          program: patch.program === undefined ? held.detail.program : patch.program,
          home: patch.home === undefined ? held.detail.home : patch.home,
          launch: patch.launch ?? held.detail.launch,
          endpoint: patch.endpoint === undefined ? held.detail.endpoint : patch.endpoint,
          variables:
            patch.variables?.map((variable) =>
              variable.secret ? { ...variable, value: null } : variable,
            ) ?? held.detail.variables,
          defaultModel:
            patch.defaultModel === undefined ? held.detail.defaultModel : patch.defaultModel,
          hiddenModels: patch.hiddenModels ?? held.detail.hiddenModels,
        },
      }));
    },
    addable: async () => {
      const held = catalog.get().executors;
      const count = (family: AdapterFamily) =>
        held.filter((instance) => instance.family === family).length;
      const family = (
        id: AdapterFamily,
        name: string,
        installed: boolean,
        command: string,
      ): AddableExecutor => ({
        id,
        kind: "family",
        family: id,
        name,
        about: null,
        installed,
        instances: count(id),
        ownAccount: id !== "antigravity",
        step: installed ? null : { kind: "install", command, url: null },
      });
      const agent = (
        id: string,
        name: string,
        about: string,
        installed = true,
      ): AddableExecutor => ({
        id,
        kind: "agent",
        family: "acp",
        name,
        about,
        installed,
        instances: held.filter((instance) => instance.name === name).length,
        ownAccount: false,
        step: installed ? null : { kind: "install", command: `npm install -g ${id}`, url: null },
      });
      return [
        family("claude-code", "Claude Code", true, ""),
        family("codex", "Codex", true, ""),
        family("opencode", "OpenCode", true, ""),
        family("pi", "Pi", true, ""),
        family(
          "antigravity",
          "Antigravity",
          false,
          "curl -fsSL https://antigravity.google/cli/install.sh | bash",
        ),
        agent("gemini", "Gemini CLI", "Google's open-source terminal agent"),
        agent("goose", "Goose", "An extensible agent from Block", false),
        agent("qwen-code", "Qwen Code", "Alibaba's coding agent"),
        agent("kiro", "Kiro", "AWS's spec-driven agent", false),
        agent("cursor-agent", "Cursor", "Cursor's command-line agent"),
        agent("github-copilot", "GitHub Copilot", "Copilot's command-line agent"),
        agent("auggie", "Auggie", "Augment Code's agent", false),
        agent("openhands", "OpenHands", "An open platform for coding agents"),
      ];
    },
    add: async (addition) => {
      await new Promise<void>((resolve) => {
        timers.set(resolve, 420);
      });
      const current = catalog.get();
      const family = addition.kind === "family" ? addition.family : "acp";
      const like = current.executors.find((held) => held.family === family);
      const id = `exe_sample_added_${String(current.executors.length)}`;
      const name =
        addition.name ?? (addition.kind === "agent" ? addition.agentId : (like?.name ?? family));
      const own = addition.kind === "family" && addition.ownAccount;
      catalog.set({
        ...current,
        executors: [
          ...current.executors,
          {
            id,
            family,
            name,
            enabled: true,
            signedIn: own ? "no" : "unknown",
            ceiling: "edits",
            mode: "ask",
            models: own ? [] : (like?.models ?? []),
            capabilities: like?.capabilities ?? [],
            readiness: own
              ? signedOut({ kind: "signIn", command: null, inProgram: null, fromApp: true })
              : { ...readyReadiness, checkedAt: Date.now() },
            detail: {
              ...plainDetail,
              source: "added",
              canForget: true,
              canDisable: true,
              canEdit: true,
              program:
                addition.kind === "agent"
                  ? "/opt/homebrew/bin/npx"
                  : (addition.program ?? like?.detail.program ?? null),
              launch: addition.kind === "command" ? addition.launch : [],
              home: own ? `/Users/ada/Library/Application Support/Kraka/executors/${id}` : null,
              signInWays: own ? ["browser"] : [],
            },
          },
        ],
      });
      return id;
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
