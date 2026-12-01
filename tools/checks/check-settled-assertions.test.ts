import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findUnsettled, findUnsettledAssertions } from "./check-settled-assertions";
import { rejection, settled } from "../fixtures/shared/settled";

test("an assertion that waits inside expect is reported with its line and kind", () => {
  const source = [
    'await expect(client.send("input.send", payload)).rejects.toThrow("invalidState");',
    "await expect(",
    "  reader.next(),",
    ").rejects.toBeInstanceOf(ProtocolError);",
    "await expect(started).resolves.toEqual({ kind: 'ready' });",
    "await expect(done).not.rejects.toThrow();",
    "return expect (pending) . rejects . toThrow();",
  ].join("\n");
  expect(findUnsettled(source)).toEqual([
    { line: 1, kind: "rejects" },
    { line: 2, kind: "rejects" },
    { line: 5, kind: "resolves" },
    { line: 6, kind: "rejects" },
    { line: 7, kind: "rejects" },
  ]);
}, 30000);
test("an assertion on a value that was awaited first is accepted", () => {
  const source = [
    'expect(await settled(client.send("input.send", payload))).toThrow("invalidState");',
    "expect(await rejection(reader.next())).toBeInstanceOf(ProtocolError);",
    "expect(await started).toEqual({ kind: 'ready' });",
    "expect(result.rejects).toBe(0);",
    "expect(() => parse(frame)).toThrow();",
    "// await expect(done).rejects.toThrow();",
    'const text = "await expect(done).rejects.toThrow()";',
    "const sample = `expect(done).resolves`;",
    "check.expect(done).rejects.toThrow();",
  ].join("\n");
  expect(findUnsettled(source)).toEqual([]);
}, 30000);
test("only live suites and files that start a process are held to the rule", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kraka-settled-check-"));
  try {
    await mkdir(join(dir, "tools", "live"), { recursive: true });
    await mkdir(join(dir, "packages", "unit", "src"), { recursive: true });
    await writeFile(
      join(dir, "tools", "live", "sample.live.test.ts"),
      'test("1. waits inside", async () => {\n  await expect(send()).rejects.toThrow();\n}, 60000);\n',
    );
    await writeFile(
      join(dir, "tools", "peer.test.ts"),
      'const peer = Bun.spawn(["peer"]);\ntest("reply", async () => {\n  await expect(reply(peer)).resolves.toBe(1);\n}, 30000);\n',
    );
    await writeFile(
      join(dir, "packages", "unit", "src", "pure.test.ts"),
      'test("pure", async () => {\n  await expect(parse()).rejects.toThrow();\n});\n',
    );
    const result = await findUnsettledAssertions(dir);
    expect(result).toMatchObject({ files: 3, checked: 2 });
    expect(result.violations).toEqual([
      {
        file: "tools/live/sample.live.test.ts",
        line: 2,
        kind: "rejects",
        because: "it is a live suite",
      },
      { file: "tools/peer.test.ts", line: 3, kind: "resolves", because: "it starts a process" },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
test("settled hands back the value or rethrows the reason; rejection returns the reason", async () => {
  const failure = Error("invalidState: the round has ended");
  expect(await settled(Promise.reject(failure))).toThrow("invalidState");
  expect((await settled(Promise.resolve(7)))()).toBe(7);
  expect(await settled(Promise.resolve(7))).not.toThrow();
  expect(await rejection(Promise.reject(failure))).toBe(failure);
  let resolved: unknown;
  try {
    await rejection(Promise.resolve(7));
  } catch (error) {
    resolved = error;
  }
  expect(String(resolved)).toBe("Error: Expected the promise to reject, but it resolved");
}, 30000);
