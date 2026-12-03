import { join, relative, resolve } from "node:path";
import { repositoryRoot } from "../fixtures/shared/repository";

export const tablePath = "packages/interface-core/src/text/table.ts";

const scanned = ["apps", "packages", "tools"];

export function messageKeys(table: string): string[] {
  const end = table.indexOf("export interface MessageArgs");
  const union = table.slice(table.indexOf("export type MessageKey"), end === -1 ? undefined : end);
  return Array.from(union.matchAll(/\|\s*"([^"]+)"/g), ([, key]) => key ?? "");
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function keyShapes(source: string): RegExp[] {
  const shapes: RegExp[] = [];
  for (const [, body = ""] of source.matchAll(/`([^`]*\$\{[^`]*)`/g)) {
    const parts = body.split(/\$\{[^}]*\}/);
    if (!/^[a-z]+\.[\w./]*$/.test(parts[0] ?? "")) continue;
    shapes.push(new RegExp(`^${parts.map(escaped).join("[\\w./]*")}$`));
  }
  return shapes;
}

export function namedKeys(source: string): Set<string> {
  return new Set(Array.from(source.matchAll(/[A-Za-z_]\w*(?:[./]\w+)+/g), ([token]) => token));
}

export function unreferencedKeys(keys: readonly string[], sources: readonly string[]): string[] {
  const named = new Set<string>();
  const shapes: RegExp[] = [];
  for (const source of sources) {
    for (const token of namedKeys(source)) named.add(token);
    shapes.push(...keyShapes(source));
  }
  return keys.filter((key) => !named.has(key) && !shapes.some((shape) => shape.test(key)));
}

export async function findUnreferencedKeys(root: string) {
  const keys = messageKeys(await Bun.file(join(root, tablePath)).text());
  const sources: string[] = [];
  for (const directory of scanned)
    for (const path of new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: join(root, directory) })) {
      const file = relative(root, join(root, directory, path)).replaceAll("\\", "/");
      if (file === tablePath || file.split("/").includes("node_modules")) continue;
      sources.push(await Bun.file(join(root, file)).text());
    }
  return {
    keys: keys.length,
    files: sources.length,
    unreferenced: unreferencedKeys(keys, sources),
  };
}

if (import.meta.main) {
  const root = resolve(process.argv[2] ?? repositoryRoot);
  const { keys, files, unreferenced } = await findUnreferencedKeys(root);
  for (const key of unreferenced) console.error(`${tablePath}: ${key} is not named in any source.`);
  if (unreferenced.length) {
    console.error(
      `${unreferenced.length} text keys are not named literally or by a template such as \`err.git.\${reason}\`. Remove them from MessageKey, MessageArgs and both language tables.`,
    );
    process.exit(1);
  }
  console.log(`All ${keys} text keys are named in ${files} source files`);
}
