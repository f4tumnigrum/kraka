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

/**
 * The first steps of every writer, in the one order both hosts take them: claim the processes
 * this one will start, check that the state directory is private, take its writer lock, open the
 * store, and open the writer features on the store.
 *
 * A start that does not get the lock is given what `openWriter` answered. A start that fails
 * once it holds the lock gives back what it had opened and throws what failed.
 *
 * What comes after differs by host and stays with the host: who the owner is, the access host,
 * the thread work, the listener, and when each of them closes. So this hands over three closers
 * by name, and each host puts them where its own shutdown has always had them.
 */
export async function openWriterBase(
  stateDir: string,
  input: {
    mark: WriterStartupMark;
    /** What the caller hands the writer. Asked once the state directory is known. */
    setup(directory: string): WriterSetup | undefined;
    /** The recovery scope of a replay writer. */
    recovery?: RecoveryScope;
    /** Runs with the lock held and the store not yet open. A service checks its upgrade here. */
    locked?(lease: DirectoryWriter, directory: string): void | Promise<void>;
    /** Runs on the open store before any feature opens. A service repairs its receipt here. */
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
      /** The caller's setup with every point of its probe filled in. */
      setup: { ...setup, probe },
      services,
      /** Closes the features that have something to close, in the order they opened. */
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
