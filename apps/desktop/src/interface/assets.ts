import path from "node:path";
import { appHost, appScheme } from "@kraka/interface-core";

export const manifestName = "ui-manifest.json";

export type Manifest = ReadonlyMap<string, string>;

export interface Asset {
  readonly file: string;
  readonly type: string;
}

const encodedSeparator = /%2f|%5c/i;
export const servedPath = /^(\/[A-Za-z0-9_@-][A-Za-z0-9_.@-]*)+$/;

export function parseManifest(text: string): Manifest {
  const value: unknown = JSON.parse(text);
  const files: unknown =
    typeof value === "object" && value !== null && "files" in value ? value.files : undefined;
  const manifest = new Map<string, string>();
  if (typeof files === "object" && files !== null) {
    for (const [name, type] of Object.entries(files)) {
      if (servedPath.test(name) && typeof type === "string") {
        manifest.set(name, type);
      }
    }
  }
  return manifest;
}

export function assetFor(root: string, manifest: Manifest, address: string): Asset | null {
  const url = URL.parse(address);
  if (
    url?.protocol !== `${appScheme}:` ||
    url.host !== appHost ||
    encodedSeparator.test(url.pathname)
  ) {
    return null;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  const type = servedPath.test(pathname) ? manifest.get(pathname) : undefined;
  return type === undefined ? null : { file: path.join(root, ...pathname.split("/")), type };
}
