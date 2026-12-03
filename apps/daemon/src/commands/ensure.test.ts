import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureRunning } from "./ensure";

const dir = mkdtempSync(join(tmpdir(), "kraka-ensure-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("ensure reports a background start that fails, with its private log, instead of waiting forever", async () => {
  const state = join(dir, "state");
  await expect(
    ensureRunning({
      stateDirectory: state,
      launcher: [process.execPath, "-e", "process.exit(3)"],
      deadlineMs: 1500,
    }),
  ).rejects.toThrow("exited with status 3");
  expect(statSync(join(state, "background.log")).mode & 0o777).toBe(0o600);
  expect(statSync(state).mode & 0o077).toBe(0);
}, 10_000);
