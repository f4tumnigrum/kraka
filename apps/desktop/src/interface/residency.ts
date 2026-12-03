export const quitChoices = ["ask", "keep", "stop"] as const;
export type QuitChoice = (typeof quitChoices)[number];

export function parseQuitChoice(value: unknown): QuitChoice {
  return quitChoices.find((choice) => choice === value) ?? "ask";
}

export type LastWindow = "background" | "dock" | "quit";

export function afterLastWindow(platform: NodeJS.Platform, working: boolean): LastWindow {
  if (working) return "background";
  return platform === "darwin" ? "dock" : "quit";
}

export type QuitPlan = "exit" | "ask" | "leave" | "stop";

export function quitPlan(rounds: number, choice: QuitChoice): QuitPlan {
  if (rounds === 0) return "exit";
  if (choice === "ask") return "ask";
  return choice === "stop" ? "stop" : "leave";
}

export function trayWanted(working: boolean, background: boolean): boolean {
  return working && background;
}
