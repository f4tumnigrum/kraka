import { basename, dirname, join, resolve } from "node:path";
import { realpath } from "node:fs/promises";
import { serviceManager } from "@kraka/environment";
import { localConfiguration } from "@kraka/cli-client";
import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import { unixService, type ServiceSpec } from "./native";
import { windowsService } from "./windows";

export const nativeService = (spec: ServiceSpec, credential?: string) =>
  process.platform === "win32" ? windowsService(spec, credential) : unixService(spec);
export async function serviceSpec(
  directory: string,
  executable = process.execPath,
): Promise<ServiceSpec> {
  const binary = await realpath(executable);
  const root =
    basename(binary) === "kraka-service.exe" ? dirname(binary) : resolve(dirname(binary), "../..");
  const selected = await readActiveRelease(root);
  const stateDirectory = await realpath(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return resolve(directory);
  });
  return {
    root,
    stateDirectory,
    launcher: process.platform === "win32" ? join(root, "kraka-service.exe") : selected.launcher,
  };
}
export function hostService(spec: ServiceSpec, credential?: string) {
  return serviceManager({
    stateDirectory: spec.stateDirectory,
    manager: nativeService(spec, credential),
    selected: () => readActiveRelease(spec.root),
    configuration: (p) =>
      localConfiguration(p.environmentId, p.endpoint, AbortSignal.timeout(10000)).catch(() => null),
  });
}
