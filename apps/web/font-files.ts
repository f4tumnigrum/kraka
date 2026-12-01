import { dirname, join, normalize, sep } from "node:path";
import manifest from "./package.json";

export const fontPackages: readonly string[] = Object.keys(manifest.dependencies).filter((name) =>
  name.startsWith("@fontsource"),
);

export function fontPackageDirectory(name: string): string {
  return dirname(Bun.resolveSync(`${name}/package.json`, import.meta.dir));
}

export function fontFile(path: string): string | null {
  const name = fontPackages.find((pkg) => path.startsWith(`${pkg}/`));
  if (name === undefined) return null;
  const directory = fontPackageDirectory(name);
  const file = normalize(join(directory, path.slice(name.length + 1)));
  return file.startsWith(directory + sep) ? file : null;
}
