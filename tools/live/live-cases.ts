import * as v from "valibot";

// A live suite states what a run of it must show, in a comment such as
//   // Live cases 3; required groups ["1.", "2.", "3."]
// This module reads that declaration and compares a run with it.

export type LiveDeclaration = {
  /** How many cases must pass. */
  cases: number;
  /** For each of these, one passing case must have a title that starts with it and a space. */
  groups: string[];
};

/** The declaration a suite states, or undefined when it states none. */
export function liveDeclaration(source: string): LiveDeclaration | undefined {
  const declared = /^\/\/ Live cases (\d+); required groups (\[[^\n]*\])$/m.exec(source);
  if (!declared) return;
  return {
    cases: Number(declared[1]),
    groups: v.parse(v.array(v.string()), JSON.parse(declared[2] ?? "")),
  };
}

/** The titles of the cases `bun test` reported as passed, without their describe blocks. */
export function passedTitles(output: string): string[] {
  return Bun.stripANSI(output)
    .split(/\r?\n/)
    .filter((line) => line.startsWith("(pass) "))
    .map((line) => line.slice(7).split(" > ").at(-1) ?? "");
}

/** Why the passed cases fall short of the declaration, or undefined when they meet it. */
export function liveShortfall(declaration: LiveDeclaration, passed: string[]): string | undefined {
  if (passed.length !== declaration.cases)
    return "expected " + declaration.cases + " passing cases, saw " + passed.length;
  const missing = declaration.groups.filter(
    (group) => !passed.some((title) => title.startsWith(group + " ")),
  );
  if (missing.length) return "is missing passing groups " + JSON.stringify(missing);
}
