import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { repositoryRoot } from "../fixtures/shared/repository";
import { interfacePath } from "./release-archive";

export interface InterfaceFile {
  readonly path: string;
  readonly data: Buffer;
}

export async function buildReleaseInterface(out: string) {
  const builder = join(repositoryRoot, "apps/web/build.ts");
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

async function walk(root: string, directory: string, found: InterfaceFile[]) {
  for (const item of await readdir(join(root, directory), { withFileTypes: true })) {
    const path = directory ? `${directory}/${item.name}` : item.name;
    if (!interfacePath(path)) throw Error(`The interface build has an unsupported path: ${path}`);
    if (item.isDirectory()) await walk(root, path, found);
    else if (item.isFile())
      found.push({ path, data: await readFile(join(root, ...path.split("/"))) });
    else throw Error(`The interface build has a non-regular file: ${path}`);
  }
}

export async function collectInterface(root: string) {
  const facts = await stat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!facts?.isDirectory()) throw Error(`No built interface at ${root}`);
  const found: InterfaceFile[] = [];
  await walk(root, "", found);
  if (found.length === 0) throw Error(`The built interface at ${root} is empty`);
  if (!found.some((file) => file.path === "index.html" && file.data.length > 0))
    throw Error(`The built interface at ${root} has no index.html`);
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
