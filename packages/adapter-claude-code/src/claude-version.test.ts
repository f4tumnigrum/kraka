import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeCliVersion } from "./adapter";

const dir = mkdtempSync(join(tmpdir(), "kraka-claude-version-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }), 10_000);

function program(name: string, output: string) {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\necho '${output}'\n`);
  chmodSync(path, 0o755);
  return path;
}

test("only Claude Code's own version line counts as its version; a wrapper's is no version", async () => {
  const env = { PATH: process.env.PATH ?? "" };
  expect(await claudeCliVersion(program("claude", "2.1.335 (Claude Code)"), dir, env)).toBe(
    "2.1.335",
  );
  expect(await claudeCliVersion(program("reclaude", "v1.8.11"), dir, env)).toBeNull();
}, 10_000);
