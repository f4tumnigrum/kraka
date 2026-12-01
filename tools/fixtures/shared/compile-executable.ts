import { mkdirSync, statSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Compiles `entry` with `bun build --compile` into `<directory>/<name>`, with `.exe` on Windows,
 * and returns that absolute path. The directory is created when it is missing.
 *
 * Every call compiles. A caller that wants to reuse a product checks for it itself: a product
 * found on disk may be what an interrupted compile left, or come from an entry that has changed.
 * Two calls may run at once when they differ in directory or name.
 *
 * The compile runs in the caller's working directory, and two things follow from that in Bun
 * 1.4.5. The product holds each bundled module's path relative to that directory, so compiling
 * from elsewhere changes the product's bytes. And Bun first writes a `.<random>.bun-build` file
 * there, which it moves to the product at the end and leaves behind when it is interrupted.
 *
 * `timeoutMs` ends a compile that runs longer. Without it only the caller's own deadline does.
 */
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
