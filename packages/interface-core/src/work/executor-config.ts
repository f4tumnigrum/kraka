import type { ExecutorVariable, NextStep, SignInWay } from "./executor-health";
import type { AdapterFamily, ModelPick, PermissionMode } from "./work";

export interface ExecutorChange {
  readonly name?: string;
  readonly program?: string | null;
  readonly home?: string | null;
  readonly launch?: readonly string[];
  readonly endpoint?: string | null;
  readonly variables?: readonly ExecutorVariable[];
  readonly defaultModel?: ModelPick | null;
  readonly ceiling?: PermissionMode;
  readonly mode?: PermissionMode;
  readonly hiddenModels?: readonly string[];
}

export interface AddableExecutor {
  readonly id: string;
  readonly kind: "family" | "agent";
  readonly family: AdapterFamily;
  readonly name: string;
  readonly about: string | null;
  readonly installed: boolean;
  readonly instances: number;
  readonly ownAccount: boolean;
  readonly step: NextStep | null;
}

export type ExecutorAddition =
  | {
      readonly kind: "family";
      readonly family: AdapterFamily;
      readonly name: string | null;
      readonly program: string | null;
      readonly ownAccount: boolean;
    }
  | { readonly kind: "agent"; readonly agentId: string; readonly name: string | null }
  | {
      readonly kind: "command";
      readonly name: string;
      readonly program: string;
      readonly launch: readonly string[];
    };

export function launchWords(line: string): readonly string[] {
  const words: string[] = [];
  let word = "";
  let quote: string | null = null;
  let held = false;
  for (const char of line) {
    if (quote !== null) {
      if (char === quote) quote = null;
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      held = true;
    } else if (/\s/.test(char)) {
      if (word !== "" || held) words.push(word);
      word = "";
      held = false;
    } else {
      word += char;
    }
  }
  if (word !== "" || held) words.push(word);
  return words;
}

export function launchLine(words: readonly string[]): string {
  return words
    .map((word) => (word === "" || /[\s"']/.test(word) ? `"${word.replaceAll('"', '\\"')}"` : word))
    .join(" ");
}

export function variableNameValid(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}

export function modeChoices(ceiling: PermissionMode): readonly PermissionMode[] {
  const all: readonly PermissionMode[] = ["ask", "edits", "open"];
  return all.slice(0, all.indexOf(ceiling) + 1);
}

export function maskAccount(account: string): string {
  const at = account.lastIndexOf("@");
  if (at > 0) return `${account.slice(0, 1)}•••${account.slice(at)}`;
  const chars = Array.from(account);
  if (chars.length <= 4) return "•".repeat(Math.max(3, chars.length));
  return `${chars.slice(0, 2).join("")}•••${chars.slice(-2).join("")}`;
}
