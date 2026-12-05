import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { chmod, lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { Database } from "bun:sqlite";
import * as v from "valibot";
import { activateRelease, readActiveRelease } from "@kraka/client-runtime/installed-release";
import {
  canonicalJson,
  ReleaseVersionSchema,
  REQUEST_METHODS,
  type CommandReceipt,
  type SignedRequest,
} from "@kraka/protocol";
import {
  ENVIRONMENT_MIGRATION_CATALOG,
  InterfaceFilesSchema,
  ReleaseSchema,
  UpgradeCoordinator,
  UpgradeBackupSchema,
  type ReleaseVerifier,
  type DirectoryWriter,
  type InterfaceFile,
  type LocalActor,
  type Migration,
  type Release,
  type UpgradeObservation,
  type UpgradeState,
  createVerifiedBackup,
  installInterface,
  interfaceMatches,
  markStartupDetail,
  readDatabaseHeader,
  restoreVerifiedBackup,
  stageReceipt,
} from "@kraka/environment";
import { checkCommand, commandIntent, recordCommand } from "@kraka/environment";
import { releaseDirectory } from "@kraka/protocol";
import type { EnvironmentStore } from "@kraka/environment";
import { inspectDatabase, recoverUpgrade } from "@kraka/environment";
import type { BootReport } from "@kraka/environment";

declare const KRAKA_UPGRADE_FIXTURE: "A" | "B" | false;
const upgradeFixture = typeof KRAKA_UPGRADE_FIXTURE === "undefined" ? false : KRAKA_UPGRADE_FIXTURE;

const repositorySchema = v.strictObject({
  baseUrl: v.pipe(v.string(), v.minLength(1)),
  publicKey: v.pipe(v.string(), v.minLength(1)),
});
const manifestSchema = v.strictObject({
  release: ReleaseSchema,
  interfaceFiles: v.optional(InterfaceFilesSchema),
  signature: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]+$/)),
});
type SignedManifest = v.InferOutput<typeof manifestSchema>;
type Repository = v.InferOutput<typeof repositorySchema>;
type UpgradeRequest = Extract<SignedRequest, { method: "environment.upgrade" }>;
type RequestStart = (request: {
  stateDirectory: string;
  expectedVersion: string;
  restart?: boolean;
}) => Promise<unknown>;

function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

function localHttpAddress(url: URL) {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
}

async function readRepository(stateDirectory: string): Promise<Repository> {
  const source = v.parse(
    repositorySchema,
    JSON.parse(await readFile(join(stateDirectory, "upgrade", "repository.json"), "utf8")),
  );
  const url = new URL(source.baseUrl);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && localHttpAddress(url)))
    throw Error("Release repository must use HTTPS or a loopback fixture");
  return { ...source, baseUrl: url.href.endsWith("/") ? url.href : url.href + "/" };
}

async function readWithIdleTimeout(url: URL, expectedBytes?: number) {
  const controller = new AbortController();
  const timeout = Promise.withResolvers<never>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const resetTimer = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      controller.abort();
      timeout.reject(Error("Release download received no bytes for 30,000 ms"));
    }, 30_000);
  };
  resetTimer();
  try {
    const response = await Promise.race([
      fetch(url, { signal: controller.signal, headers: { "User-Agent": "kraka-upgrade/1" } }),
      timeout.promise,
    ]);
    if (!response.ok || !response.body) throw Error("Release repository returned no artifact");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const part = await Promise.race([reader.read(), timeout.promise]);
      if (part.done) break;
      if (part.value.byteLength) {
        chunks.push(part.value);
        total += part.value.byteLength;
        if (expectedBytes !== undefined && total > expectedBytes) {
          controller.abort();
          throw Error("Release repository returned a larger file than its manifest");
        }
        resetTimer();
      }
    }
    if (total === 0 && expectedBytes !== 0)
      throw Error("Release repository returned an empty artifact");
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function signedManifestPayload(manifest: Omit<SignedManifest, "signature">) {
  return Buffer.from(
    canonicalJson(
      manifest.interfaceFiles
        ? { release: manifest.release, interfaceFiles: manifest.interfaceFiles }
        : manifest.release,
    ),
  );
}

export function releaseVerifier(repository: Repository) {
  const verifier: ReleaseVerifier = {
    async verify(input: { manifest: unknown; executable: Uint8Array; targetVersion: string }) {
      const envelope = v.parse(manifestSchema, input.manifest);
      if (envelope.release.version !== input.targetVersion)
        throw Error("Release manifest version does not match the request");
      const key = createPublicKey(repository.publicKey);
      if (
        !verify(
          null,
          signedManifestPayload(envelope),
          key,
          Buffer.from(envelope.signature, "base64url"),
        )
      )
        throw Error("Release manifest signature is invalid");
      if (digest(input.executable) !== envelope.release.digest)
        throw Error("Release executable digest does not match its manifest");
      return { release: envelope.release, interfaceFiles: envelope.interfaceFiles ?? null };
    },
  };
  return verifier;
}

function interfaceReader(repository: Repository, version: string) {
  return (file: InterfaceFile) =>
    readWithIdleTimeout(
      new URL(
        ["interface", version, ...file.path.split("/")].map(encodeURIComponent).join("/"),
        repository.baseUrl,
      ),
      file.bytes,
    );
}

export async function downloadRelease(stateDirectory: string, targetVersion: string) {
  const repository = await readRepository(stateDirectory);
  const manifestUrl = new URL("manifest/" + encodeURIComponent(targetVersion), repository.baseUrl);
  const executableUrl = new URL(
    "artifact/" + encodeURIComponent(targetVersion),
    repository.baseUrl,
  );
  const manifest = JSON.parse(new TextDecoder().decode(await readWithIdleTimeout(manifestUrl)));
  const executable = await readWithIdleTimeout(executableUrl);
  const verified = await releaseVerifier(repository).verify({
    manifest,
    executable,
    targetVersion,
  });
  return {
    repository,
    manifest: v.parse(manifestSchema, manifest),
    release: verified.release,
    executable,
    readInterface: interfaceReader(repository, targetVersion),
  };
}

async function replaceManifest(releaseRoot: string, manifest: SignedManifest) {
  const path = join(releaseRoot, "release.json");
  const temporary = path + "." + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify(manifest) + "\n", { flag: "wx", mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function servesInterface(installRoot: string) {
  const active = await readActiveRelease(installRoot).catch(() => null);
  if (!active) return false;
  const web = await lstat(join(active.directory, "web")).catch(() => null);
  return web !== null;
}

export async function publishRelease(
  installRoot: string,
  target: {
    release: Release;
    executable: Uint8Array;
    manifest: SignedManifest;
    readInterface: (file: InterfaceFile) => Promise<Uint8Array>;
  },
) {
  const root = await realpath(installRoot);
  if (!target.manifest.interfaceFiles && (await servesInterface(root)))
    throw Error(
      "Release manifest lists no interface files, but this installation serves an interface",
    );
  const releaseRoot = join(root, releaseDirectory({ version: target.release.version }));
  const executableName = process.platform === "win32" ? "kraka.exe" : "kraka";
  const finalExecutable = join(releaseRoot, executableName);
  try {
    const stat = await lstat(finalExecutable);
    const installedManifest = v.parse(
      manifestSchema,
      JSON.parse(await readFile(join(releaseRoot, "release.json"), "utf8")),
    );
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      digest(await readFile(finalExecutable)) !== target.release.digest ||
      canonicalJson(installedManifest.release) !== canonicalJson(target.release)
    )
      throw Error("Installed release directory conflicts with the verified artifact");
    const files = target.manifest.interfaceFiles;
    if (files) {
      await installInterface(releaseRoot, files, target.readInterface);
      if (canonicalJson(installedManifest) !== canonicalJson(target.manifest))
        await replaceManifest(releaseRoot, target.manifest);
    }
    return { version: target.release.version, executable: finalExecutable, directory: releaseRoot };
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  await mkdir(join(root, "releases"), { recursive: true, mode: 0o700 });
  const staging = join(root, "releases", ".staging-" + randomUUID());
  await mkdir(staging, { mode: 0o700 });
  try {
    const executable = join(staging, executableName);
    await writeFile(executable, target.executable, { flag: "wx", mode: 0o700 });
    await chmod(executable, 0o755);
    await writeFile(
      join(staging, "active.json"),
      JSON.stringify({ version: target.release.version }) + "\n",
      { flag: "wx", mode: 0o600 },
    );
    await writeFile(join(staging, "release.json"), JSON.stringify(target.manifest) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    if (target.manifest.interfaceFiles)
      await installInterface(staging, target.manifest.interfaceFiles, target.readInterface);
    if (digest(await readFile(executable)) !== target.release.digest)
      throw Error("Staged release digest changed before publication");
    await rename(staging, releaseRoot);
    return { version: target.release.version, executable: finalExecutable, directory: releaseRoot };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function verifiedInstalledRelease(
  stateDirectory: string,
  installRoot: string,
  version: string,
) {
  const repository = await readRepository(stateDirectory);
  const directory = join(await realpath(installRoot), releaseDirectory({ version }));
  const executablePath = join(directory, process.platform === "win32" ? "kraka.exe" : "kraka");
  const stat = await lstat(executablePath).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink()) return null;
  const manifest: unknown = JSON.parse(await readFile(join(directory, "release.json"), "utf8"));
  const verified = await releaseVerifier(repository).verify({
    manifest,
    executable: await readFile(executablePath),
    targetVersion: version,
  });
  if (verified.interfaceFiles && !(await interfaceMatches(directory, verified.interfaceFiles)))
    throw Error("Installed release interface does not match its manifest");
  return { release: verified.release, executablePath, directory };
}

function environmentTarget(store: EnvironmentStore) {
  return { kind: "environment" as const, environmentId: store.writer.environmentId };
}

export class UpgradeRuntime {
  private frozen = false;
  private staging: Promise<void> = Promise.resolve();
  private readonly pending = new Map<string, { intent: string; result: Promise<CommandReceipt> }>();

  constructor(
    private readonly input: {
      store: EnvironmentStore;
      writer: DirectoryWriter;
      installRoot: string;
      release: Release;
      requestStart: RequestStart;
      drain: () => Promise<void>;
    },
  ) {}

  isFrozen() {
    return this.frozen;
  }

  async accept(actor: LocalActor, request: UpgradeRequest): Promise<CommandReceipt> {
    const { store } = this.input;
    const target = environmentTarget(store);
    const context = { actor, transaction: store, commandId: request.commandId };
    const checked = checkCommand(
      context,
      REQUEST_METHODS.upgradeEnvironment,
      request.payload,
      target,
    );
    if (checked.receipt) return checked.receipt;
    const intent = commandIntent(actor, request.method, target, request.payload);
    const pending = this.pending.get(request.commandId);
    if (pending) {
      if (pending.intent !== intent)
        return { kind: "rejected", commandId: request.commandId, failure: { kind: "idConflict" } };
      return pending.result;
    }
    const result = this.staging.then(() => this.stage(actor, request, intent));
    this.staging = result.then(
      () => {},
      () => {},
    );
    this.pending.set(request.commandId, { intent, result });
    try {
      return await result;
    } finally {
      this.pending.delete(request.commandId);
    }
  }

  private async stage(actor: LocalActor, request: UpgradeRequest, intent: string) {
    const { store, writer, installRoot, release } = this.input;
    const targetVersion = v.parse(ReleaseVersionSchema, request.payload.targetVersion);
    if (this.frozen || targetVersion === release.version)
      return {
        kind: "rejected",
        commandId: request.commandId,
        failure: { kind: "invalidState" },
      } satisfies CommandReceipt;
    const coordinator = store.services.upgradeCoordinator;
    const current = await coordinator.read();
    if (
      !current ||
      current.state.phase !== "idle" ||
      current.state.active.version !== release.version
    )
      return {
        kind: "rejected",
        commandId: request.commandId,
        failure: { kind: "invalidState" },
      } satisfies CommandReceipt;
    const downloaded = await downloadRelease(writer.stateDirectory, targetVersion);
    await publishRelease(installRoot, downloaded);
    const pointer = await readActiveRelease(installRoot);
    if (pointer.version !== release.version) throw Error("Active release changed during staging");
    const header = readDatabaseHeader(store.db);
    if (!header) throw Error("Cannot upgrade an uninitialized environment");
    const receipt: CommandReceipt = {
      kind: "accepted",
      commandId: request.commandId,
      result: { kind: "actionAccepted" },
    };
    const acceptedRequest = stageReceipt(actor.id, request.commandId, intent, receipt);
    await coordinator.transition(
      writer,
      { kind: "stage", commandId: request.commandId, target: downloaded.release },
      {
        activeVersion: pointer.version,
        database: header,
        artifact: {
          kind: "verified",
          version: downloaded.release.version,
          digest: downloaded.release.digest,
        },
        restoredBackupDigest: null,
        backup: null,
        health: "notStarted",
      },
      acceptedRequest,
    );
    const committed = recordCommand(
      { actor, transaction: store, commandId: request.commandId },
      REQUEST_METHODS.upgradeEnvironment,
      request.payload,
      environmentTarget(store),
      () => {
        coordinator.persistDatabaseJournal(store.db);
        return receipt;
      },
    );
    if (committed.kind !== "accepted") return committed;
    this.frozen = true;
    void Promise.resolve()
      .then(() => this.executeStagedUpgrade())
      .catch((error: unknown) => {
        console.error("Environment upgrade stopped before activation", error);
      });
    return committed;
  }

  private async executeStagedUpgrade() {
    const { store, writer, installRoot, drain, requestStart } = this.input;
    await drain();
    const coordinator = store.services.upgradeCoordinator;
    const journal = await coordinator.read();
    if (!journal || journal.state.phase !== "staged") throw Error("Upgrade staging state changed");
    const state = journal.state;
    const target = await verifiedInstalledRelease(
      writer.stateDirectory,
      installRoot,
      state.target.version,
    );
    if (!target) throw Error("Verified target release disappeared before backup");
    const backup = await createVerifiedBackup(coordinator, store.db, {
      environmentId: writer.environmentId,
      stateDirectory: writer.stateDirectory,
      commandId: state.commandId,
      previousVersion: state.previous.version,
    });
    const observation: UpgradeObservation = {
      activeVersion: state.previous.version,
      database: backup.header,
      artifact: { kind: "verified", version: state.target.version, digest: state.target.digest },
      restoredBackupDigest: null,
      backup,
      health: "notStarted",
    };
    await coordinator.transition(
      writer,
      { kind: "verify", commandId: state.commandId },
      observation,
    );
    await fixtureBarrier(writer.stateDirectory, "backupVerified", state.commandId);
    await activateRelease(installRoot, {
      version: state.target.version,
      digest: state.target.digest,
    });
    await fixtureBarrier(writer.stateDirectory, "pointerSelected", state.commandId);
    await requestStart({
      stateDirectory: writer.stateDirectory,
      expectedVersion: state.target.version,
      restart: true,
    });
    if ((await readActiveRelease(installRoot)).version !== state.target.version)
      throw Error("Service restart did not select the target release");
  }
}

type BootPreparation = {
  release: Release;
  state: UpgradeState;
  recoveryOutcome: BootReport["recoveryOutcome"];
  restartRequested: boolean;
};

async function readHeaderAt(path: string) {
  const exists = await Bun.file(path).exists();
  if (!exists) return null;
  const db = new Database(path, { readonly: true, strict: true });
  try {
    return readDatabaseHeader(db);
  } finally {
    db.close(true);
  }
}

async function readBackup(
  stateDirectory: string,
  coordinator: UpgradeCoordinator,
  state: Exclude<UpgradeState, { phase: "idle" } | { phase: "rolledBack" }>,
) {
  const backup = "backup" in state ? state.backup : null;
  if (backup) return backup;
  const path = await coordinator.backupPath(state.commandId);
  if (!(await Bun.file(path).exists())) return null;
  const db = new Database(path, { readonly: true, strict: true });
  try {
    const header = readDatabaseHeader(db);
    if (!header) return null;
    return v.parse(UpgradeBackupSchema, {
      environmentId: state.environmentId,
      stateDirectory,
      commandId: state.commandId,
      version: state.previous.version,
      path: join("upgrade", "backups", basename(path)),
      digest: digest(await readFile(path)),
      header,
    });
  } finally {
    db.close(true);
  }
}

async function health(databasePath: string, stateDirectory: string) {
  if (
    upgradeFixture &&
    (await Bun.file(join(stateDirectory, "upgrade", "fixture.json")).exists())
  ) {
    const fixture: unknown = await Bun.file(join(stateDirectory, "upgrade", "fixture.json")).json();
    if (v.safeParse(v.object({ healthFailure: v.optional(v.boolean()) }), fixture).success) {
      const parsed = v.parse(v.object({ healthFailure: v.optional(v.boolean()) }), fixture);
      if (parsed.healthFailure) return "failed" as const;
    }
  }
  const db = new Database(databasePath, { readonly: true, strict: true });
  try {
    const result = db.query<{ quick_check: string }, []>("PRAGMA quick_check").get();
    return result?.quick_check === "ok" ? ("ready" as const) : ("failed" as const);
  } catch {
    return "failed" as const;
  } finally {
    db.close(true);
  }
}

function applyMigration(step: Migration, db: Database) {
  if (step.id === "upgrade-fixture-first") {
    const result = db
      .query("UPDATE upgrade_fixture_rows SET value='B' WHERE id='first' AND value='A'")
      .run();
    if (result.changes !== 1) throw Error("First fixture migration row changed unexpectedly");
    return;
  }
  if (step.id === "upgrade-fixture-second") {
    const result = db
      .query("UPDATE upgrade_fixture_rows SET value='B' WHERE id='second' AND value='A'")
      .run();
    if (result.changes !== 1) throw Error("Second fixture migration row changed unexpectedly");
    return;
  }
  throw Error("No migration implementation is registered for " + step.id);
}

async function fixtureBarrier(
  stateDirectory: string,
  point:
    | "dispatch"
    | "startupBeforeDatabase"
    | "backupVerified"
    | "pointerSelected"
    | "beforeStepCommit"
    | "afterStepCommit"
    | "finalHeaderCommitted",
  commandId: string,
  step?: string,
) {
  if (!upgradeFixture) return;
  await import("./upgrade-fixture-barrier").then((fixture) =>
    fixture.pauseAtBarrier({ stateDirectory, point, commandId, ...(step && { step }) }),
  );
}

export function fixtureDispatchGate(stateDirectory: string) {
  if (!upgradeFixture) return {};
  return {
    beforeDispatch: (threadId: string) =>
      fixtureBarrier(stateDirectory, "dispatch", "dispatch", threadId),
  };
}

export async function prepareUpgradeBoot(input: {
  stateDirectory: string;
  installRoot: string;
  writer: DirectoryWriter;
  binaryVersion: string;
  requestStart: RequestStart;
}): Promise<BootPreparation> {
  const { stateDirectory, installRoot, writer, requestStart } = input;
  const binaryVersion = v.parse(ReleaseVersionSchema, input.binaryVersion);
  const selected = await readActiveRelease(installRoot);
  markStartupDetail("upgrade.pointer.read");
  const stateFile = new UpgradeCoordinator(stateDirectory);
  let journal = await stateFile.read();
  markStartupDetail("upgrade.state.read");
  if (selected.version !== binaryVersion) throw Error("Active release does not match this process");
  if (journal?.state.phase === "idle") {
    if (
      journal.state.environmentId !== writer.environmentId ||
      journal.state.stateDirectory !== stateDirectory ||
      journal.state.active.version !== binaryVersion ||
      canonicalJson(journal.state.active.catalog) !== canonicalJson(ENVIRONMENT_MIGRATION_CATALOG)
    )
      throw Error("Idle upgrade state does not match the installed release");
    return {
      release: journal.state.active,
      state: journal.state,
      recoveryOutcome: "served",
      restartRequested: false,
    };
  }
  const executable = await realpath(process.execPath);
  const currentBytes = await readFile(executable);
  markStartupDetail("upgrade.release.hash");
  const release: Release = v.parse(ReleaseSchema, {
    version: binaryVersion,
    digest: digest(currentBytes),
    catalog: ENVIRONMENT_MIGRATION_CATALOG,
  });
  const databasePath = join(stateDirectory, "environment.sqlite");
  if (upgradeFixture)
    await fixtureBarrier(
      stateDirectory,
      "startupBeforeDatabase",
      journal?.state.commandId ?? "startup",
    );
  let header = await readHeaderAt(databasePath);
  markStartupDetail("upgrade.database.header");
  if (header) {
    const compatibility = inspectDatabase(release.catalog, header);
    if (compatibility.kind === "refuse") throw Error(compatibility.reason);
  }
  if (selected.version !== binaryVersion) throw Error("Active release does not match this process");
  if (!journal) {
    journal = await stateFile.initialize({
      phase: "idle",
      environmentId: writer.environmentId,
      stateDirectory,
      active: release,
    });
  }
  let recoveryOutcome: BootReport["recoveryOutcome"] = header ? "served" : "fresh";
  let restartRequested = false;
  for (let attempt = 0; attempt < 32; attempt++) {
    const state = journal.state;
    if (state.phase === "idle") {
      if (!header) return { release, state, recoveryOutcome: "fresh", restartRequested };
      const observedHeader = header ?? { format: state.active.catalog.initial, ledger: [] };
      const action = recoverUpgrade(state, {
        activeVersion: selected.version,
        database: observedHeader,
        artifact: { kind: "verified", version: release.version, digest: release.digest },
        restoredBackupDigest: null,
        backup: null,
        health: "ready",
      });
      if (action.kind !== "serve") throw Error("Upgrade state requires inspection");
      return { release, state, recoveryOutcome, restartRequested };
    }

    const installed = await verifiedInstalledRelease(
      stateDirectory,
      installRoot,
      state.target.version,
    ).catch(() => null);
    const artifact = installed
      ? {
          kind: "verified" as const,
          version: installed.release.version,
          digest: installed.release.digest,
        }
      : { kind: "unavailable" as const };
    const backup =
      state.phase === "rolledBack" ? null : await readBackup(stateDirectory, stateFile, state);
    let restoredBackupDigest: string | null = null;
    if (backup && (await Bun.file(databasePath).exists())) {
      const bytes = await readFile(databasePath);
      if (digest(bytes) === backup.digest) restoredBackupDigest = backup.digest;
    }
    header = await readHeaderAt(databasePath);
    const preMigrationHealth =
      (state.phase === "verified" || state.phase === "migrating") &&
      selected.version === state.target.version
        ? await health(databasePath, stateDirectory)
        : "notStarted";
    const observation: UpgradeObservation = {
      activeVersion: selected.version,
      database: header ?? { format: state.previous.catalog.initial, ledger: [] },
      artifact,
      restoredBackupDigest,
      backup,
      health: preMigrationHealth,
    };
    const action = recoverUpgrade(state, observation);
    if (action.kind === "inspect" || action.kind === "rejectStage" || action.kind === "serve")
      throw Error("Upgrade recovery requires inspection");
    if (action.kind === "stageBackup" || action.kind === "verifyBackup") {
      let verifiedBackup = backup;
      if (action.kind === "stageBackup") {
        if (!header) throw Error("Cannot snapshot an uninitialized database");
        const db = new Database(databasePath, { readonly: true, strict: true });
        try {
          verifiedBackup = await createVerifiedBackup(stateFile, db, {
            environmentId: writer.environmentId,
            stateDirectory,
            commandId: state.commandId,
            previousVersion: state.previous.version,
          });
        } finally {
          db.close(true);
        }
      }
      if (!verifiedBackup) throw Error("Verified database backup is unavailable");
      await stateFile.transition(
        writer,
        { kind: "verify", commandId: state.commandId },
        { ...observation, backup: verifiedBackup },
      );
      journal = await stateFile.read();
      if (!journal) throw Error("Upgrade state disappeared after backup verification");
      recoveryOutcome = "resumed";
      continue;
    }
    if (action.kind === "activateTarget") {
      if (!installed) throw Error("Verified target release is unavailable");
      await activateRelease(installRoot, {
        version: state.target.version,
        digest: state.target.digest,
      });
      if (state.phase === "verified")
        await fixtureBarrier(stateDirectory, "pointerSelected", state.commandId);
      await requestStart({ stateDirectory, expectedVersion: state.target.version, restart: true });
      restartRequested = true;
      throw Error("Target service restart was requested");
    }
    if (action.kind === "beginMigration") {
      await stateFile.transition(
        writer,
        { kind: "beginMigration", commandId: state.commandId },
        observation,
      );
      journal = await stateFile.read();
      if (!journal) throw Error("Upgrade state disappeared before migration");
      recoveryOutcome = "resumed";
      continue;
    }
    if (action.kind === "migrate") {
      if (state.phase !== "migrating") throw Error("Migration action has no active migration");
      const db = new Database(databasePath, { strict: true });
      try {
        await import("@kraka/environment").then(({ applyMigrationTransaction }) =>
          applyMigrationTransaction(
            db,
            writer,
            state,
            observation,
            action.step.id,
            applyMigration,
            {
              beforeCommit: () =>
                fixtureBarrier(stateDirectory, "beforeStepCommit", state.commandId, action.step.id),
              afterCommit: () =>
                fixtureBarrier(stateDirectory, "afterStepCommit", state.commandId, action.step.id),
            },
          ),
        );
      } finally {
        db.close(true);
      }
      header = await readHeaderAt(databasePath);
      if (header && inspectDatabase(state.target.catalog, header).kind === "open")
        await fixtureBarrier(stateDirectory, "finalHeaderCommitted", state.commandId);
      journal = await stateFile.read();
      if (!journal) throw Error("Upgrade state disappeared during migration");
      recoveryOutcome = "migrated";
      continue;
    }
    if (action.kind === "recordCommit") {
      await stateFile.transition(
        writer,
        { kind: "commit", commandId: state.commandId },
        observation,
      );
      journal = await stateFile.read();
      if (!journal) throw Error("Upgrade state disappeared after migration commit");
      recoveryOutcome = "migrated";
      continue;
    }
    if (action.kind === "beginRollback") {
      const reason =
        preMigrationHealth === "failed" ? "Target health check failed" : "Target migration failed";
      await stateFile.transition(
        writer,
        { kind: "beginRollback", commandId: state.commandId, reason },
        observation,
      );
      journal = await stateFile.read();
      if (!journal) throw Error("Upgrade state disappeared before rollback");
      recoveryOutcome = "rolledBack";
      continue;
    }
    if (action.kind === "restoreBackup") {
      if (!backup) throw Error("Verified rollback backup is unavailable");
      const restored = await restoreVerifiedBackup(stateDirectory, backup);
      header = await readHeaderAt(databasePath);
      journal = await stateFile.read();
      if (!journal) throw Error("Upgrade state disappeared after backup restore");
      const updated = {
        ...observation,
        database: header ?? observation.database,
        restoredBackupDigest: restored,
      };
      if (journal.state.phase === "rollingBack") {
        const nextAction = recoverUpgrade(journal.state, updated);
        if (nextAction.kind !== "activatePrevious") throw Error("Restored backup did not verify");
      }
      recoveryOutcome = "rolledBack";
      continue;
    }
    if (action.kind === "activatePrevious") {
      await activateRelease(installRoot, {
        version: state.previous.version,
        digest: state.previous.digest,
      });
      await requestStart({
        stateDirectory,
        expectedVersion: state.previous.version,
        restart: true,
      });
      restartRequested = true;
      throw Error("Previous service restart was requested");
    }
    if (action.kind === "recordRollback") {
      await stateFile.transition(
        writer,
        {
          kind: "rolledBack",
          commandId: state.commandId,
          reason: state.phase === "rollingBack" ? state.reason : "Restored verified backup",
        },
        observation,
      );
      journal = await stateFile.read();
      if (!journal) throw Error("Upgrade state disappeared after rollback");
      recoveryOutcome = "rolledBack";
      continue;
    }
    if (action.kind === "servePrevious") {
      return { release, state, recoveryOutcome: "rolledBack", restartRequested };
    }
    if (action.kind === "startTarget" || action.kind === "finish") {
      return { release, state, recoveryOutcome, restartRequested };
    }
  }
  throw Error("Upgrade recovery exceeded its phase limit");
}

export async function finishUpgradeBoot(input: {
  store: EnvironmentStore;
  writer: DirectoryWriter;
  activeVersion: string;
}) {
  const coordinator = input.store.services.upgradeCoordinator;
  const journal = await coordinator.read();
  if (!journal || journal.state.phase === "idle") return journal;
  const state = journal.state;
  if (state.phase !== "committed" && state.phase !== "rolledBack") return journal;
  const header = readDatabaseHeader(input.store.db);
  if (!header) throw Error("Database header is missing after upgrade boot");
  const artifact =
    state.phase === "committed"
      ? { kind: "verified" as const, version: state.target.version, digest: state.target.digest }
      : {
          kind: "verified" as const,
          version: state.previous.version,
          digest: state.previous.digest,
        };
  const observation: UpgradeObservation = {
    activeVersion: input.activeVersion,
    database: header,
    artifact,
    restoredBackupDigest: null,
    backup: "backup" in state ? state.backup : null,
    health: "ready",
  };
  return coordinator.transition(
    input.writer,
    { kind: "finish", commandId: state.commandId },
    observation,
  );
}
