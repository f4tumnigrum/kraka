import { join } from "node:path";
import type { ExecutorSetup } from "@kraka/environment";
import { acpAgentProfiles } from "@kraka/adapter-acp";
import { antigravityDataDirectory } from "./translate";

export const antigravityProfile = acpAgentProfiles.find((p) => p.id === "antigravity-acp") ?? null;

export const antigravitySetup: ExecutorSetup = {
  label: "Antigravity",
  command: "agy",
  installLocations: () => [],
  configurationRoot: {
    variable: "KRAKA_ANTIGRAVITY_GEMINI_DIR",
    fallback: (home) => join(home, antigravityDataDirectory),
    stored: "whenNamed",
  },
  historyRoot: null,
  markers: (root) => [join(root, "antigravity-cli", "installation_id")],
  history: null,
  install: null,
  signIn: { command: "agy acp --login", inProgram: null },
  loginInteractions: [],
  update: null,
  supportedVersion: "1.5.0",
  recommendedVersion: "1.5.23",
};
