import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import * as v from "valibot";
import { liveDeclaration, liveShortfall, passedTitles } from "./live-cases";

const suiteShell = v.picklist(["bash", "default"]);
const selectedShell = v.parse(v.optional(suiteShell), process.argv[2]);
const logDirectory = process.env.RUNNER_TEMP ?? ".build/live";
await mkdir(logDirectory, { recursive: true });
const suites = Array.from(new Bun.Glob("tools/live/*.live.test.ts").scanSync()).sort();
if (!suites.length) throw Error("No live suites found");
let files = 0,
  cases = 0,
  groups = 0;
// Every suite runs even after one fails, so one run shows every failure. Each suite keeps its
// own log and junit file. The failures are listed at the end and make the exit code non-zero.
const failures: string[] = [];
for (const path of suites) {
  const source = await Bun.file(path).text();
  const shell = v.parse(suiteShell, /^\/\/ Live shell (.+)$/m.exec(source)?.[1] ?? "default");
  if (selectedShell && selectedShell !== shell) continue;
  files++;
  const failed = (reason: string) => {
    failures.push(path + " " + reason);
    console.error("Live suite failed: " + path + " " + reason);
  };
  const env = Object.fromEntries(
    Array.from(source.matchAll(/^\/\/ Live env (\w+)=(.+)$/gm), ([, key, value]) => [key, value]),
  );
  if (shell === "bash") env.NO_COLOR = "1";
  const declared = liveDeclaration(source);
  if (!declared) {
    failed("has no live case and group declaration");
    continue;
  }
  const junit = /^\/\/ Live junit ([\w.-]+\.xml)$/m.exec(source)?.[1];
  const reporter = junit
    ? ["--reporter=junit", "--reporter-outfile=" + join(logDirectory, junit)]
    : [];
  const child = Bun.spawn([process.execPath, "test", "./" + path, ...reporter], {
    stdout: "pipe",
    stderr: "pipe",
    ...(Object.keys(env).length && { env: { ...process.env, ...env } }),
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const output = stdout + stderr;
  const name = path.replaceAll("\\", "/").split("/").at(-1)?.split(".")[0];
  await Bun.write(join(logDirectory, name + ".log"), output);
  process.stdout.write(output);
  if (code !== 0) {
    failed("exited with " + code);
    continue;
  }
  const passed = passedTitles(output);
  const shortfall = liveShortfall(declared, passed);
  if (shortfall) {
    failed(shortfall);
    continue;
  }
  cases += passed.length;
  groups += declared.groups.length;
}
if (failures.length) {
  console.error(
    `${failures.length} of ${files} live suites failed:\n` +
      failures.map((failure) => "  " + failure).join("\n"),
  );
  console.error(
    `Verified ${cases} passing live cases and ${groups} required groups in the other ${files - failures.length} suites`,
  );
  process.exit(1);
}
console.log(
  `Verified ${cases} passing live cases and ${groups} required groups in ${files} suites`,
);
