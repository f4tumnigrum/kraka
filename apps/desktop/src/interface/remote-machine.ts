import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { EnvironmentId } from "@kraka/protocol";
import type { TransactionalState } from "@kraka/client-runtime";
import { openLocalInputs } from "@kraka/client-runtime/sqlite";
import { forgetRegistration, readDeviceKey } from "../device-key";
import { log } from "./log";
import { remoteRoutes } from "./machine-store";
import type { MachineHooks, RemoteMachine } from "./machines-service";
import { remoteReach } from "./remote-reach";
import type { SshLink } from "./ssh-reach";
import type { WorkSocketFactory } from "./work-connection";
import { openWorkService, type KeyRenewal, type ListedRow } from "./work-service";

export function machineDirectory(desk: string, environmentId: EnvironmentId): string {
  return join(
    desk,
    "machines",
    createHash("sha256").update(environmentId).digest("hex").slice(0, 32),
  );
}

export function openRemoteMachine(input: {
  readonly desk: string;
  readonly devices: string;
  readonly catalog: TransactionalState;
  readonly environmentId: EnvironmentId;
  readonly hooks: MachineHooks;
  readonly renewal: KeyRenewal | null;
  readonly listed?: (rows: readonly ListedRow[]) => void;
  readonly socket?: WorkSocketFactory;
  readonly ssh?: SshLink;
  readonly forgetMs?: number;
}): RemoteMachine {
  const { environmentId, devices } = input;
  const directory = machineDirectory(input.desk, environmentId);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const own = openLocalInputs(join(directory, "work.sqlite"));
  const service = openWorkService({
    site: {
      ...(input.renewal === null ? {} : { renewal: input.renewal }),
      state: own.state,
      outbox: own.outbox,
    },
    reach: remoteReach({
      environmentId,
      key: (id) => readDeviceKey(devices, id),
      async routes(identity, step) {
        const direct = await remoteRoutes(input.catalog, identity);
        const tunnelled = input.ssh === undefined ? null : await input.ssh.route(step);
        return tunnelled === null ? direct : [tunnelled, ...direct];
      },
    }),
    ...(input.listed === undefined ? {} : { listed: input.listed }),
    ...(input.socket === undefined ? {} : { socket: input.socket }),
    observed: input.hooks.state,
  });
  let closing: Promise<void> | null = null;
  const close = () => {
    closing ??= service
      .close()
      .then(() => input.ssh?.close())
      .finally(() => own.close());
    return closing;
  };
  return {
    service,
    close,
    async forget() {
      let deviceId: string;
      try {
        deviceId = (await readDeviceKey(devices, environmentId)).registration.deviceId;
      } catch {
        return;
      }
      await Promise.race([
        service.rpc("device.forget", { deviceId }).catch(() => null),
        new Promise((resolve) => setTimeout(resolve, input.forgetMs ?? 5_000)),
      ]);
    },
    async drop() {
      await close();
      try {
        forgetRegistration(devices, environmentId);
      } catch {
        log("error", "could not forget a removed machine's registration");
      }
      await rm(directory, { recursive: true, force: true });
    },
  };
}
