import { basename, dirname, join, resolve } from "node:path";
import { realpath } from "node:fs/promises";
import { readBootReport, serviceManager } from "@kraka/environment";
import { localConfiguration } from "@kraka/cli-client";
import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import { unixService, type ServiceSpec } from "./native";
import { windowsService } from "./windows";

export const nativeService = (spec: ServiceSpec, credential?: string) =>
  process.platform === "win32" ? windowsService(spec, credential) : unixService(spec);
async function canonicalDirectory(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (
      !(error instanceof Error && "code" in error && error.code === "ENOENT") ||
      dirname(path) === path
    )
      throw error;
    return join(await canonicalDirectory(dirname(path)), basename(path));
  }
}
export async function serviceSpec(
  directory: string,
  executable = process.execPath,
): Promise<ServiceSpec> {
  const binary = await realpath(executable);
  const root =
    basename(binary) === "kraka-service.exe" ? dirname(binary) : resolve(dirname(binary), "../..");
  const selected = await readActiveRelease(root);
  const stateDirectory = await canonicalDirectory(resolve(directory));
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

export async function serviceStatus({ stateDirectory }: { stateDirectory: string }) {
  const spec = await serviceSpec(stateDirectory);
  const [status, bootReport] = await Promise.all([
    hostService(spec).inspect(),
    readBootReport(spec.stateDirectory),
  ]);
  return {
    ...status,
    bootReport:
      status.instanceId !== null && bootReport?.instanceId === status.instanceId
        ? bootReport
        : null,
  };
}
export async function requestStart(request: {
  stateDirectory: string;
  expectedVersion: string;
  restart?: boolean;
}) {
  const spec = await serviceSpec(request.stateDirectory);
  return hostService(spec).requestStart({ ...request, stateDirectory: spec.stateDirectory });
}
