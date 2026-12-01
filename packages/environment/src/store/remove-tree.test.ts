import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { abandonedPreflightScratch, createPreflightScratch } from "../forge/publication-scratch";
import { removalHeld, removeTree } from "./remove-tree";

const failure = (code: string) => Object.assign(Error(code), { code });
function attempts(codes: (string | null)[]) {
  const waits: number[] = [];
  let calls = 0;
  return {
    waits,
    calls: () => calls,
    options: {
      remove: async () => {
        const code = codes[calls++];
        if (code) throw failure(code);
      },
      wait: async (ms: number) => {
        waits.push(ms);
      },
    },
  };
}

test("a held tree is removed again after a longer wait each time", async () => {
  const run = attempts(["EBUSY", "ENOTEMPTY", "EPERM", null]);
  await removeTree("held", run.options);
  expect(run.calls()).toBe(4);
  expect(run.waits).toEqual([50, 100, 150]);
});

test("the last failure of a tree that stays held is thrown after the retries", async () => {
  const run = attempts(["EBUSY", "EBUSY", "EPERM"]);
  const thrown = await removeTree("held", { ...run.options, retries: 2, delayMs: 10 }).catch(
    (error: unknown) => error,
  );
  expect(thrown).toMatchObject({ code: "EPERM" });
  expect(removalHeld(thrown)).toBe(true);
  expect(run.calls()).toBe(3);
  expect(run.waits).toEqual([10, 20]);
});

test("a failure that is not a held entry is thrown without a retry", async () => {
  const run = attempts(["EACCES", null]);
  const thrown = await removeTree("denied", run.options).catch((error: unknown) => error);
  expect(thrown).toMatchObject({ code: "EACCES" });
  expect(removalHeld(thrown)).toBe(false);
  expect(run.calls()).toBe(1);
  expect(run.waits).toEqual([]);
});

test("a real tree is removed, and a missing one counts as removed", async () => {
  const root = mkdtempSync(join(tmpdir(), "kraka-remove-tree-"));
  mkdirSync(join(root, "objects", "ab"), { recursive: true });
  writeFileSync(join(root, "objects", "ab", "cd"), "blob");
  await removeTree(root);
  expect(existsSync(root)).toBe(false);
  await removeTree(root);
});

test("only preflight directories left in the state directory are listed for the next start", async () => {
  const state = mkdtempSync(join(tmpdir(), "kraka-preflight-"));
  try {
    const left = [createPreflightScratch(state), createPreflightScratch(state)];
    mkdirSync(join(state, "capture-scratch"));
    writeFileSync(join(state, "publication-preflight-note"), "a file, not a directory");
    expect(abandonedPreflightScratch(state).sort()).toEqual(left.sort());
  } finally {
    await removeTree(state);
  }
});
