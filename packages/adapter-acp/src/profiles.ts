import { basename } from "node:path";

export type AcpAgentProfile = {
  id: string;
  name: string;
  version: string;
  launches: readonly { executable: string; args: readonly string[] }[];
  signIn?: readonly string[];
  modes?: Readonly<Record<"ask" | "edits" | "open", string>>;
  steering?: boolean;
  source?: string;
};

export const acpRegistrySource = {
  url: "https://github.com/agentclientprotocol/registry",
  commit: "ef3374c31a0d86792030289ba26796c2ac2592d2",
  fetchedAt: "2026-12-03",
  executables:
    "binary entries name their archive command; npx entries name the bin of their npm package version",
} as const;

const documented: Readonly<Record<string, Partial<AcpAgentProfile>>> = {
  "antigravity-acp": {
    signIn: ["agy", "acp", "--login"],
    modes: { ask: "default", edits: "accept-edits", open: "auto" },
    steering: true,
    source:
      "https://antigravity.google/docs/ide/extensions/acp/ and the agy 1.5.0 and later release notes at https://github.com/google-antigravity/antigravity-cli/releases (fetched 2026-12-03)",
  },
  gemini: {
    signIn: ["gemini"],
    source:
      "https://github.com/google-gemini/gemini-cli#authentication-options (fetched 2026-12-03)",
  },
};

const registry: readonly AcpAgentProfile[] = [
  {
    id: "agoragentic-acp",
    name: "Agoragentic",
    version: "1.3.0",
    launches: [{ executable: "agoragentic-mcp", args: ["--acp"] }],
  },
  {
    id: "amp-acp",
    name: "Amp",
    version: "0.13.0",
    launches: [{ executable: "amp-acp", args: [] }],
  },
  {
    id: "antigravity-acp",
    name: "Google Antigravity",
    version: "1.5.2",
    launches: [
      { executable: "agy", args: ["acp"] },
      { executable: "agy_acp_server.par", args: [] },
    ],
  },
  {
    id: "auggie",
    name: "Auggie CLI",
    version: "0.37.0",
    launches: [{ executable: "auggie", args: ["--acp"] }],
  },
  {
    id: "autohand",
    name: "Autohand Code",
    version: "0.9.13",
    launches: [{ executable: "autohand", args: ["--acp"] }],
  },
  { id: "bob", name: "Bob", version: "2.1.0", launches: [{ executable: "bob", args: ["acp"] }] },
  {
    id: "claude-acp",
    name: "Claude Agent",
    version: "0.114.0",
    launches: [{ executable: "claude-agent-acp", args: [] }],
  },
  {
    id: "cline",
    name: "Cline",
    version: "3.0.76",
    launches: [{ executable: "cline", args: ["--acp"] }],
  },
  {
    id: "codebuddy-code",
    name: "Codebuddy Code",
    version: "2.188.1",
    launches: [
      { executable: "cbc", args: ["--acp"] },
      { executable: "codebuddy", args: ["--acp"] },
      { executable: "cbc-prewarm", args: ["--acp"] },
      { executable: "codebuddy-code", args: ["--acp"] },
      { executable: "codebuddy-lowmem", args: ["--acp"] },
    ],
  },
  {
    id: "codex-acp",
    name: "Codex",
    version: "2.13.0",
    launches: [{ executable: "codex-acp", args: [] }],
  },
  {
    id: "cortex-code",
    name: "Cortex Code",
    version: "1.0.73",
    launches: [{ executable: "cortex", args: ["acp", "serve"] }],
  },
  {
    id: "corust-agent",
    name: "Corust Agent",
    version: "0.6.0",
    launches: [{ executable: "corust-agent-acp", args: [] }],
  },
  {
    id: "crow-cli",
    name: "crow-cli",
    version: "0.1.51",
    launches: [{ executable: "crow-cli", args: ["acp"] }],
  },
  {
    id: "cursor",
    name: "Cursor",
    version: "2026.12.02",
    launches: [{ executable: "cursor-agent", args: ["acp"] }],
  },
  {
    id: "deepagents",
    name: "DeepAgents",
    version: "0.1.7",
    launches: [{ executable: "deepagents-acp", args: [] }],
  },
  {
    id: "devin",
    name: "Devin",
    version: "3000.16.11",
    launches: [{ executable: "devin", args: ["acp"] }],
  },
  {
    id: "dimcode",
    name: "DimCode",
    version: "0.5.36",
    launches: [
      { executable: "dim", args: ["acp"] },
      { executable: "dimcode", args: ["acp"] },
    ],
  },
  {
    id: "dirac",
    name: "Dirac",
    version: "0.6.3",
    launches: [{ executable: "dirac", args: ["--acp"] }],
  },
  {
    id: "factory-droid",
    name: "Factory Droid",
    version: "1.26.0",
    launches: [{ executable: "droid", args: ["exec", "--output-format", "acp-daemon"] }],
  },
  {
    id: "fast-agent",
    name: "fast-agent",
    version: "0.10.66",
    launches: [{ executable: "fast-agent-acp", args: ["-x"] }],
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    version: "0.72.0",
    launches: [{ executable: "gemini", args: ["--acp"] }],
  },
  {
    id: "github-copilot-cli",
    name: "GitHub Copilot",
    version: "1.0.119",
    launches: [{ executable: "copilot", args: ["--acp"] }],
  },
  {
    id: "github-copilot",
    name: "GitHub Copilot",
    version: "1.576.0",
    launches: [{ executable: "copilot-language-server", args: ["--acp"] }],
  },
  {
    id: "glm-acp-agent",
    name: "GLM Agent",
    version: "1.19.0",
    launches: [{ executable: "glm-acp-agent", args: [] }],
  },
  {
    id: "goose",
    name: "goose",
    version: "1.61.1",
    launches: [{ executable: "goose", args: ["acp"] }],
  },
  {
    id: "grok-build",
    name: "Grok Build",
    version: "1.0.103",
    launches: [{ executable: "grok", args: ["agent", "stdio"] }],
  },
  {
    id: "harn",
    name: "Harn",
    version: "0.10.204",
    launches: [{ executable: "harn", args: ["serve", "acp"] }],
  },
  {
    id: "junie",
    name: "Junie",
    version: "4231.4.0",
    launches: [{ executable: "junie", args: ["--acp=true"] }],
  },
  {
    id: "kilo",
    name: "Kilo",
    version: "7.8.32",
    launches: [
      { executable: "kilo", args: ["acp"] },
      { executable: "kilocode", args: ["acp"] },
    ],
  },
  {
    id: "kimchi",
    name: "Kimchi",
    version: "1.45.0",
    launches: [{ executable: "kimchi", args: ["--mode", "acp"] }],
  },
  {
    id: "kimi-code",
    name: "Kimi Code",
    version: "2.9.0",
    launches: [{ executable: "kimi", args: ["acp"] }],
  },
  {
    id: "kimi",
    name: "Kimi CLI (Legacy)",
    version: "1.52.0",
    launches: [{ executable: "kimi", args: ["acp"] }],
  },
  {
    id: "kiro",
    name: "Kiro CLI",
    version: "3.8.1",
    launches: [{ executable: "kiro-cli", args: ["acp"] }],
  },
  {
    id: "minimax-code",
    name: "MiniMax Code",
    version: "0.8.2",
    launches: [{ executable: "code-acp", args: ["acp"] }],
  },
  {
    id: "minion-code",
    name: "Minion Code",
    version: "0.1.44",
    launches: [{ executable: "minion-code", args: ["acp"] }],
  },
  {
    id: "mistral-vibe",
    name: "Mistral Vibe",
    version: "3.2.0",
    launches: [{ executable: "vibe-acp", args: [] }],
  },
  {
    id: "muse-code",
    name: "Muse Code",
    version: "1.4.25",
    launches: [{ executable: "muse", args: ["acp"] }],
  },
  {
    id: "nova",
    name: "Nova",
    version: "1.1.70",
    launches: [
      { executable: "nova", args: ["acp"] },
      { executable: "compass", args: ["acp"] },
    ],
  },
  {
    id: "opencode",
    name: "OpenCode",
    version: "2.4.4",
    launches: [{ executable: "opencode", args: ["acp"] }],
  },
  {
    id: "pi-acp",
    name: "pi ACP",
    version: "0.0.35",
    launches: [{ executable: "pi-acp", args: [] }],
  },
  {
    id: "poolside",
    name: "Poolside",
    version: "1.0.16",
    launches: [{ executable: "pool-darwin-arm64", args: ["acp"] }],
  },
  {
    id: "qoder",
    name: "Qoder CLI",
    version: "1.1.105",
    launches: [
      { executable: "qoder", args: ["--acp"] },
      { executable: "qodercli", args: ["--acp"] },
    ],
  },
  {
    id: "qwen-code",
    name: "Qwen Code",
    version: "0.29.3",
    launches: [{ executable: "qwen", args: ["--acp", "--experimental-skills"] }],
  },
  {
    id: "sigit",
    name: "siGit Code",
    version: "1.7.11",
    launches: [{ executable: "sigit", args: [] }],
  },
  {
    id: "stakpak",
    name: "Stakpak",
    version: "0.3.88",
    launches: [{ executable: "stakpak", args: ["acp"] }],
  },
  {
    id: "vtcode",
    name: "VT Code",
    version: "0.96.14",
    launches: [{ executable: "vtcode", args: ["acp"] }],
  },
];

export const acpAgentProfiles: readonly AcpAgentProfile[] = registry.map((profile) => ({
  ...profile,
  ...documented[profile.id],
}));

export function acpProfileFor(command: string, args: readonly string[]) {
  const name = basename(command).replace(/\.(exe|cmd)$/i, "");
  const matches = acpAgentProfiles.flatMap((profile) =>
    profile.launches.flatMap((launch) => (launch.executable === name ? [{ profile, launch }] : [])),
  );
  return matches.find((m) => !args.length || Bun.deepEquals([...m.launch.args], [...args])) ?? null;
}
