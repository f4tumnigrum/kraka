import type { RepoTab } from "./RepoButton";

let remembered: RepoTab | null = null;

export function recentPanel(): RepoTab | null {
  return remembered;
}

export function rememberPanel(tab: RepoTab | null): void {
  remembered = tab;
}
