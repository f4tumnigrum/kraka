import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileExecutable } from "./compile-executable";
import { removeFixtureState } from "./replay-process";
import { rejection } from "./settled";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kraka-compile-"));
}, 30000);
afterAll(async () => {
  if (dir) await removeFixtureState(dir);
}, 60000);
const message = (failure: unknown) => (failure instanceof Error ? failure.message : "");

test("a compiled entry runs, in a directory the compile created", async () => {
  const entry = join(dir, "greeting.ts");
  await writeFile(entry, 'console.log("compiled " + process.argv[2]);\n');
  const executable = await compileExecutable(entry, join(dir, "made", "here"), "greeting");
  expect(executable).toBe(
    join(dir, "made", "here", process.platform === "win32" ? "greeting.exe" : "greeting"),
  );
  const run = Bun.spawn([executable, "once"], { stdout: "pipe", stderr: "inherit" });
  const [code, output] = await Promise.all([run.exited, new Response(run.stdout).text()]);
  expect(code).toBe(0);
  expect(output.trim()).toBe("compiled once");
}, 60000);
test("an entry that is not a file is named before anything is compiled", async () => {
  const entry = join(dir, "no-such-entry.ts");
  const failure = await rejection(compileExecutable(entry, dir, "absent"));
  expect(message(failure)).toBe(`Cannot compile ${entry}: it is not a file`);
}, 30000);
test("an entry that does not compile reports what the compiler said", async () => {
  const entry = join(dir, "broken.ts");
  await writeFile(entry, 'import "./a-module-that-is-not-there";\n');
  const failure = message(await rejection(compileExecutable(entry, dir, "broken")));
  expect(failure).toStartWith(`Compiling ${entry} failed: `);
  expect(failure).toContain("a-module-that-is-not-there");
}, 60000);
test("a compile that outlasts its limit says so and names the entry", async () => {
  const entry = join(dir, "slow.ts");
  await writeFile(entry, 'console.log("never run");\n');
  // The compile is ended part way, and Bun leaves its intermediate file in the working
  // directory when that happens. A child with the case directory as its working directory keeps
  // that file out of the repository.
  const script = `import { compileExecutable } from ${JSON.stringify(join(import.meta.dir, "compile-executable.ts"))};
    try { await compileExecutable(${JSON.stringify(entry)}, ${JSON.stringify(dir)}, "slow", 1); console.log("compiled"); }
    catch (error) { console.log(error instanceof Error ? error.message : "not an error"); }`;
  const child = Bun.spawn([process.execPath, "-e", script], {
    cwd: dir,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  expect(code).toBe(0);
  expect(output.trim()).toBe(`Compiling ${entry} timed out after 1 ms`);
}, 60000);
