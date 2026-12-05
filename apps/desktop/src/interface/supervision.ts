export const readyTimeout = 10_000;
export const exitTimeout = 3_000;

const window = 60_000;
const delays = [1000, 2000, 4000, 8000] as const;

export interface Verdict {
  readonly exits: readonly number[];
  readonly delay: number | null;
}

export function afterExit(exits: readonly number[], now: number): Verdict {
  const recent = [...exits.filter((at) => now - at < window), now];
  return { exits: recent, delay: delays[recent.length - 1] ?? null };
}

const dropped = new Set(["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_EXTRA_CA_CERTS"]);

export function coreEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !dropped.has(name) && !name.startsWith("ELECTRON_")) {
      kept[name] = value;
    }
  }
  return kept;
}
