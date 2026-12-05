import type { AdapterFamily } from "@kraka/interface-core";

const inks: Readonly<Record<AdapterFamily, string>> = {
  "claude-code": "#d97757",
  codex: "var(--foreground)",
  opencode: "#5b9bbd",
  pi: "#4d9f8a",
  antigravity: "#8c7bd1",
  acp: "#8c7bd1",
  replay: "var(--muted-foreground)",
};

export function inkOf(family: AdapterFamily | null): string {
  return family === null ? "var(--muted-foreground)" : inks[family];
}
