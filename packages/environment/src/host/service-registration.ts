import { canonicalHttpOrigin, type SessionConfiguration } from "@kraka/protocol";
import { inspectInstancePublication } from "../store/writer";

export type ManagerRecord =
  | { kind: "absent" }
  | { kind: "foreign" }
  | {
      kind: "owned";
      valid: boolean;
      process: "installed" | "stopped" | "unknown" | number;
      managerPid?: number;
    };
export interface NativeService {
  inspect(): Promise<ManagerRecord>;
  install(): Promise<void>;
  repair(): Promise<void>;
  start(restart: boolean): Promise<void>;
}
export type ServiceRegistration = {
  state: "absent" | "installed" | "running" | "stopped" | "broken" | "unknown";
  owner: "service" | null;
  executable: string;
  stateDirectory: string;
  executableVersion: string | null;
  environmentId: string | null;
  instanceId: string | null;
  pid: number | null;
  managerPid: number | null;
  routes: string[];
  reason: "serviceConflict" | "registrationMismatch" | "versionMismatch" | null;
};
type Selection = { version: string; executable: string };
type Publication = Exclude<Awaited<ReturnType<typeof inspectInstancePublication>>, string>;

export function serviceManager(input: {
  stateDirectory: string;
  manager: NativeService;
  selected(): Promise<Selection>;
  configuration(instance: Publication): Promise<SessionConfiguration | null>;
}) {
  const { stateDirectory, manager } = input;
  async function inspect(): Promise<ServiceRegistration> {
    const selected = await input.selected();
    const result: ServiceRegistration = {
      state: "unknown",
      owner: null,
      executable: selected.executable,
      stateDirectory,
      executableVersion: null,
      environmentId: null,
      instanceId: null,
      pid: null,
      managerPid: null,
      routes: [],
      reason: null,
    };
    const record = await manager.inspect();
    if (record.kind === "absent") return { ...result, state: "absent" };
    if (record.kind === "foreign") return { ...result, state: "broken", reason: "serviceConflict" };
    if (!record.valid) return { ...result, state: "broken", reason: "registrationMismatch" };
    if (typeof record.process !== "number") return { ...result, state: record.process };
    result.managerPid = record.managerPid ?? record.process;
    const instance = await inspectInstancePublication(stateDirectory);
    if (typeof instance === "string" || instance.pid !== record.process) return result;
    if (instance.version !== selected.version)
      return { ...result, state: "broken", reason: "versionMismatch" };
    const config = await input.configuration(instance);
    if (
      config?.description?.owner !== "service" ||
      config.environment.id !== instance.environmentId ||
      config.upgrade?.activeVersion !== selected.version
    )
      return result;
    const url = new URL(instance.endpoint);
    if (
      url.protocol !== "ws:" ||
      url.pathname !== "/ws" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return result;
    url.protocol = "http:";
    const origin = canonicalHttpOrigin(url.origin, URL);
    if (!origin) return result;
    const current = await manager.inspect();
    const confirmed = await inspectInstancePublication(stateDirectory);
    if (
      current.kind !== "owned" ||
      !current.valid ||
      current.process !== instance.pid ||
      typeof confirmed === "string" ||
      confirmed.instanceId !== instance.instanceId ||
      (await input.selected()).version !== selected.version
    )
      return result;
    return {
      ...result,
      state: "running",
      owner: "service",
      executableVersion: instance.version,
      pid: instance.pid,
      environmentId: instance.environmentId,
      instanceId: instance.instanceId,
      routes: [origin],
    };
  }
  async function reconcile(repair: boolean) {
    await input.selected();
    const record = await manager.inspect();
    let change: "installed" | "repaired" | "unchanged" = "unchanged";
    if (record.kind === "absent" && !repair) {
      await manager.install();
      change = "installed";
    }
    if (record.kind === "owned" && !record.valid && repair) {
      await manager.repair();
      change = "repaired";
    }
    let status = await inspect();
    if (repair && status.reason === "versionMismatch") {
      await manager.start(true);
      change = "repaired";
      status = await inspect();
    }
    return { result: status.state === "broken" ? status.reason : change, status };
  }
  return {
    inspect,
    install: () => reconcile(false),
    repair: () => reconcile(true),
    async requestStart(request: {
      stateDirectory: string;
      expectedVersion: string;
      restart?: boolean;
    }) {
      if (
        request.stateDirectory !== stateDirectory ||
        (await input.selected()).version !== request.expectedVersion
      )
        throw Error("Service selection mismatch");
      const record = await manager.inspect();
      if (record.kind !== "owned" || !record.valid) throw Error("Invalid service registration");
      const previous = await inspectInstancePublication(stateDirectory);
      if (
        typeof previous !== "string" &&
        previous.version === request.expectedVersion &&
        previous.pid === record.process
      ) {
        const status = await inspect();
        if (status.state === "running") return { result: "alreadyRunning", status };
      }
      await manager.start(
        request.restart ??
          (typeof previous !== "string" &&
            previous.pid === record.process &&
            previous.version !== request.expectedVersion),
      );
      const status = await inspect();
      return {
        result:
          status.state === "running" &&
          status.executableVersion === request.expectedVersion &&
          (typeof previous === "string" || previous.instanceId !== status.instanceId)
            ? "running"
            : "startRequested",
        status,
      };
    },
  };
}
export type ServiceManagerPort = ReturnType<typeof serviceManager>;
