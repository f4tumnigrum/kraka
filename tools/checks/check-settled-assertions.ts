import { resolve } from "node:path";
import { closing, codeOnly, processTestFiles } from "./check-test-timeouts";
import { repositoryRoot } from "../fixtures/shared/repository";

// In a test file that starts a process, `expect(promise).rejects` and `.resolves` are not allowed.
// Bun settles them on a nested event loop inside the assertion, and on Windows that loop receives
// no data from child process pipes. Wait first: `expect(await settled(promise)).toThrow(...)`.
//
// The files checked are the ones check-test-timeouts checks (processTestFiles): the live suites,
// and every test whose imports reach a file that starts a process. That set follows the import
// graph on purpose. A test that starts nothing itself leaves it when its imports stop reaching
// such a file, and fewer checked files after imports were moved is not a step back. The top of
// check-test-timeouts.ts says how a file that starts a process is recognized.

export type Unsettled = { line: number; kind: "rejects" | "resolves" };

export function findUnsettled(source: string): Unsettled[] {
  const code = codeOnly(source);
  const found: Unsettled[] = [];
  for (const match of code.matchAll(/(?<![\w$.])expect\s*\(/g)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = closing(code, open);
    if (close === -1) continue;
    const modifier = /^\s*(?:\.\s*not\s*)?\.\s*(rejects|resolves)\b/.exec(code.slice(close + 1));
    const kind = modifier?.[1];
    if (kind === "rejects" || kind === "resolves")
      found.push({ line: source.slice(0, match.index).split("\n").length, kind });
  }
  return found;
}

export async function findUnsettledAssertions(root: string) {
  const { files, checked } = await processTestFiles(root);
  const violations: { file: string; line: number; kind: string; because: string }[] = [];
  for (const { file, path, because } of checked)
    for (const { line, kind } of findUnsettled(await Bun.file(path).text()))
      violations.push({ file, line, kind, because });
  return { files, checked: checked.length, violations };
}

if (import.meta.main) {
  const { files, checked, violations } = await findUnsettledAssertions(repositoryRoot);
  for (const v of violations)
    console.error(
      `${v.file}:${v.line} expect(...).${v.kind} waits inside the assertion. The file is checked because ${v.because}.`,
    );
  if (violations.length) {
    console.error(
      `${violations.length} assertions wait for a promise on Bun's nested event loop, which receives no child process output on Windows. Await the promise first: expect(await settled(promise)).toThrow(...) or expect(await rejection(promise)), from tools/fixtures/shared/settled.ts.`,
    );
    process.exit(1);
  }
  console.log(`No expect(...).rejects or .resolves in ${checked} of ${files} test files`);
}
