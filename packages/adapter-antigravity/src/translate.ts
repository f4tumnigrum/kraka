import type { AcpAgentProfile } from "@kraka/adapter-acp";

export const antigravityDataDirectory = ".gemini";

export function antigravityArgs(
  given: readonly string[] | undefined,
  configurationRoot: string | null,
  profile: AcpAgentProfile | null,
): string[] {
  const base = given?.length
    ? [...given]
    : [...(profile?.launches.find((l) => l.executable === "agy")?.args ?? ["acp"])];
  return configurationRoot === null || base.includes("--gemini-dir")
    ? base
    : [...base, "--gemini-dir", configurationRoot];
}
