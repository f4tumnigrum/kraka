import { mkdirSync, statSync } from "node:fs";
import { resolve } from "node:path";

export async function compileExecutable(
  entry: string,
  directory: string,
  name: string,
  timeoutMs?: number,
): Promise<string> {
  if (!statSync(entry, { throwIfNoEntry: false })?.isFile())
    throw Error(`Cannot compile ${entry}: it is not a file`);
  mkdirSync(directory, { recursive: true });
  const executable = resolve(directory, process.platform === "win32" ? `${name}.exe` : name);
  const build = Bun.spawn(
    [process.execPath, "build", "--compile", entry, "--outfile", executable],
    { stdout: "ignore", stderr: "pipe" },
  );
  let expired = false;
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          expired = true;
          build.kill("SIGKILL");
        }, timeoutMs);
  try {
    const [code, errors] = await Promise.all([build.exited, new Response(build.stderr).text()]);
    if (expired) throw Error(`Compiling ${entry} timed out after ${timeoutMs} ms`);
    if (code !== 0) throw Error(`Compiling ${entry} failed: ${errors}`);
  } finally {
    clearTimeout(timer);
  }
  return executable;
}
