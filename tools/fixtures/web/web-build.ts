import { join } from "node:path";
import { repositoryRoot } from "../shared/repository";

const builder = join(repositoryRoot, "apps/web/build.ts");

export async function buildInterface(out: string) {
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "-e",
      `const { buildWeb } = await import(${JSON.stringify(builder)}); await buildWeb(${JSON.stringify(out)});`,
    ],
    { cwd: repositoryRoot, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (code !== 0) throw Error(`The interface build failed: ${stdout}${stderr}`);
  return out;
}
