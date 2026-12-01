import { ownedDirectory } from "@kraka/client-runtime/private-directory";
import {
  markStartupDetail,
  openStore,
  openWriter,
  ownDaemonDescendants,
  type DirectoryWriter,
  type EnvironmentStore,
  type RecoveryScope,
  type WriterStartupMark,
} from "@kraka/environment";
import { HostInstanceIdSchema } from "@kraka/protocol";
import * as v from "valibot";
import { writerProbe } from "../work/writer-probe";
import type { WriterSetup } from "../work/writer-setup";
import { openWriterServices } from "../writer-features/lifecycle";

export async function openWriterBase(
  stateDir: string,
  input: {
    mark: WriterStartupMark;
    setup(directory: string): WriterSetup | undefined;
    recovery?: RecoveryScope;
    locked?(lease: DirectoryWriter, directory: string): void | Promise<void>;
    stored?(store: EnvironmentStore): Promise<void>;
  },
) {
  await ownDaemonDescendants();
  const directory = await ownedDirectory(stateDir);
  const lock = await openWriter(
    directory,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 10_000,
  );
  input.mark("writerLock");
  if (lock.kind !== "writer") return lock;
  const releaseLock = () => lock.close();
  let closeStore: (() => void) | undefined;
  try {
    const setup = input.setup(directory);
    const probe = writerProbe(setup?.probe);
    probe.locked();
    const checked = input.locked?.(lock.lease, directory);
    if (checked) await checked;
    const store = openStore(lock.lease, input.recovery);
    input.mark("databaseAndQueues");
    closeStore = () => store.db.close(true);
    if (probe.capture) store.services.captures.hook = probe.capture;
    probe.opened(store);
    markStartupDetail("owner.openedHook");
    if (input.stored) await input.stored(store);
    const services = openWriterServices(store, setup);
    return {
      kind: "writer" as const,
      lock,
      directory,
      store,
      setup: { ...setup, probe },
      services,
      closeFeatures: services.close,
      closeStore,
      releaseLock,
    };
  } catch (error) {
    try {
      closeStore?.();
    } finally {
      releaseLock();
    }
    throw error;
  }
}
