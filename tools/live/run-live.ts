import { isAbsolute, join } from "node:path";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as v from "valibot";
import { declarationFor, ordinarySuites, runShortfalls } from "./live-cases";

const suiteShell = v.picklist(["bash", "default"]);
const liveEnv = (source: string): Record<string, string> =>
  Object.fromEntries(
    Array.from(source.matchAll(/^\/\/ Live env (\w+)=(.+)$/gm), ([, key, value]) => [
      key ?? "",
      value ?? "",
    ]),
  );
const testPath = (path: string) => (isAbsolute(path) || path.startsWith(".") ? path : "./" + path);

async function runSuite(run: {
  path: string;
  source: string;
  env: Record<string, string>;
  junit: string;
  output: "inherit" | "pipe";
}) {
  const env = { ...process.env, ...run.env };
  try {
    declarationFor(run.source, env);
  } catch (error) {
    return { exitCode: 1, output: "", shortfalls: [error instanceof Error ? error.message : ""] };
  }
  await rm(run.junit, { force: true });
  const child = Bun.spawn(
    [
      process.execPath,
      "test",
      testPath(run.path),
      "--reporter=junit",
      "--reporter-outfile=" + run.junit,
    ],
    {
      ...(run.output === "inherit" && { stdin: "inherit" as const }),
      stdout: run.output,
      stderr: run.output,
      ...(Object.keys(run.env).length && { env }),
    },
  );
  const text = (stream: unknown) =>
    stream instanceof ReadableStream ? new Response(stream).text() : "";
  const forward = (signal: NodeJS.Signals) => () => child.kill(signal);
  const forwards = (["SIGINT", "SIGTERM", "SIGHUP"] as const).map(
    (signal) => [signal, forward(signal)] as const,
  );
  for (const [signal, handler] of forwards) process.on(signal, handler);
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    text(child.stdout),
    text(child.stderr),
  ]).finally(() => {
    for (const [signal, handler] of forwards) process.off(signal, handler);
  });
  const report = Bun.file(run.junit);
  const shortfalls = runShortfalls({
    suite: run.path,
    source: run.source,
    env,
    exitCode,
    junit: (await report.exists()) ? await report.text() : undefined,
  });
  return { exitCode, output: stdout + stderr, shortfalls };
}

async function runOrdinarySuites(selectedShell: v.InferOutput<typeof suiteShell> | undefined) {
  const logDirectory = process.env.RUNNER_TEMP
    ? join(process.env.RUNNER_TEMP, "live-suites")
    : ".build/live";
  await mkdir(logDirectory, { recursive: true });
  const suites = Array.from(new Bun.Glob(ordinarySuites).scanSync()).sort();
  if (!suites.length) throw Error("No live suites found");
  let files = 0;
  const failures: string[] = [];
  for (const path of suites) {
    const source = await Bun.file(path).text();
    const shell = v.parse(suiteShell, /^\/\/ Live shell (.+)$/m.exec(source)?.[1] ?? "default");
    if (selectedShell && selectedShell !== shell) continue;
    files++;
    const env = liveEnv(source);
    if (shell === "bash") env.NO_COLOR = "1";
    const name = path.replaceAll("\\", "/").split("/").at(-1)?.split(".")[0];
    const ran = await runSuite({
      path,
      source,
      env,
      junit: join(logDirectory, name + ".xml"),
      output: "pipe",
    });
    await Bun.write(join(logDirectory, name + ".log"), ran.output);
    process.stdout.write(ran.output);
    for (const shortfall of ran.shortfalls) {
      failures.push(path + " " + shortfall);
      console.error("Live suite failed: " + path + " " + shortfall);
    }
  }
  if (failures.length) {
    console.error(
      `${failures.length} shortfalls in ${files} live suites:\n` +
        failures.map((failure) => "  " + failure).join("\n"),
    );
    process.exit(1);
  }
  console.log(`Verified the declared live cases of ${files} suites`);
}

async function runNamedSuite(path: string, keptJunit: string | undefined) {
  const source = await Bun.file(path).text();
  const scratch = keptJunit ? undefined : await mkdtemp(join(tmpdir(), "kraka-live-junit-"));
  const ran = await runSuite({
    path,
    source,
    env: liveEnv(source),
    junit: keptJunit ?? join(scratch ?? "", "junit.xml"),
    output: "inherit",
  }).finally(() => scratch && rm(scratch, { recursive: true, force: true }));
  for (const shortfall of ran.shortfalls)
    console.error("Live suite failed: " + path + " " + shortfall);
  if (ran.shortfalls.length) process.exit(ran.exitCode || 1);
  console.log("Verified the declared live cases of " + path);
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === "suite") {
  const [path, flag, junit] = rest;
  if (!path || rest.length > 3 || (flag !== undefined && (flag !== "--junit" || !junit)))
    throw Error("Usage: bun tools/live/run-live.ts suite <file> [--junit <path>]");
  await runNamedSuite(path, junit);
} else {
  if (rest.length) throw Error("Usage: bun tools/live/run-live.ts [default|bash]");
  await runOrdinarySuites(v.parse(v.optional(suiteShell), mode));
}
