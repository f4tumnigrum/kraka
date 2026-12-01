import { realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import * as v from "valibot";
import {
  canonicalJson,
  MessageSchema,
  NATIVE_IMPORT_LIMITS,
  NativeSessionSourceSchema,
  ObjectVersionSchema,
  REQUEST_METHODS,
  ThreadIdSchema,
  ThreadSchema,
  type AdapterFamily,
  type CapabilitySupport,
  type CommandId,
  type CommandReceipt,
  type ExecutorInstanceId,
  type ExecutorRefreshed,
  type InstancePermission,
  type NativeContinuation,
  type NativeHistoryUnavailable,
  type NativeSessionId,
  type NativeSessionImported,
  type NativeSessionListing,
  type NativeSessionRow,
  type NativeSessionSource,
  type ObjectVersion,
  type PermissionMode,
  type ProjectId,
  type SignedRequest,
  type ThreadId,
} from "@kraka/protocol";
import type { AdapterCallResult } from "../executor/adapter-contract";
import type { SessionSetup } from "../executor/adapter-types";
import type {
  NativeDiscoveredMessage,
  NativeDiscoveredSession,
  NativeDiscoveryPage,
} from "../executor/adapter-services";
import { checkCommand, recordCommand, reject, type LocalActor } from "../store/command-receipts";
import { readProject, readThread, type EnvironmentStore } from "../store/store";
import { physicalDirectory } from "../project/project-directory";
import { SessionBindings } from "./session-binding";
import { readImportedSessionSource, saveImportedSessionSource } from "./session-source";
import { threadDirectory } from "../worktree/thread-directory";
import { projectDirectory } from "../project/project-registration";

type ImportPayload = Extract<SignedRequest, { method: "executor.importNativeSession" }>["payload"];
type ListPayload = Extract<SignedRequest, { method: "executor.listNativeSessions" }>["payload"];

/** The current, verified facts of one executor instance in one project directory. */
export type NativeHistoryInstance = {
  family: AdapterFamily;
  instanceId: ExecutorInstanceId;
  displayName: string;
  enabled: boolean;
  /** The project's actual directory this instance was probed in. */
  directory: string;
  history: CapabilitySupport;
  resume: CapabilitySupport;
  readiness: ExecutorRefreshed["readiness"];
  permission: InstancePermission;
  model: SessionSetup["model"] | null;
  /** The identity a later continuation must still match. Null when the family verifies none. */
  identity: { account: string; continuationKey: string } | null;
  startable(requestedMode: PermissionMode | undefined): "yes" | "notReady" | "modeOverCeiling";
  /** False once the registration, probe or authorization this value was read under has changed. */
  current(): boolean;
  discover(request: {
    cursor: string | null;
    session: NativeSessionId | null;
  }): Promise<AdapterCallResult<NativeDiscoveryPage>>;
};
export interface NativeHistoryHost {
  instance(
    actor: LocalActor,
    projectId: ProjectId,
    instanceId: ExecutorInstanceId,
  ): Promise<NativeHistoryInstance | null>;
}
/** Tests hold both writers here before either opens its write transaction. */
export type NativeImportHooks = {
  beforeSourceInsert: ((key: string, commandId: CommandId) => Promise<void> | void) | null;
  committed: ((key: string, threadId: ThreadId, version: ObjectVersion) => void) | null;
};
export type ImportResult = {
  receipt: CommandReceipt;
  /** Present when this call or an earlier one committed the source mapping. */
  imported: NativeSessionImported | null;
};
export type NativeImportBounds = {
  sessionsPerScan: number;
  bytesPerScan: number;
  messagesPerSession: number;
  bytesPerMessage: number;
};

const mappingSchema = v.strictObject({
  source: NativeSessionSourceSchema,
  family: v.string(),
  version: ObjectVersionSchema,
  title: v.nullable(v.string()),
  createdAt: v.nullable(v.number()),
  updatedAt: v.nullable(v.number()),
});
const cursorSchema = v.strictObject({
  scope: v.string(),
  native: v.nullable(v.string()),
  offset: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
});
const sha = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

function actualPath(path: string) {
  if (!isAbsolute(path)) return null;
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}
/** A history source that names a file or directory is compared by its physical location. */
function physicalSource(value: string) {
  return actualPath(value) ?? value;
}
export function nativeSourceKey(source: NativeSessionSource) {
  return sha(
    canonicalJson([
      source.instanceId,
      source.account,
      source.directory,
      source.historySource,
      source.nativeSessionId,
    ]),
  );
}
/** Resolve aliases against the actual project directory and history source. */
export function canonicalNativeSource(
  source: NativeSessionSource,
  projectDirectory: string,
): NativeSessionSource | null {
  const directory = physicalDirectory(source.directory)?.realPath;
  if (!directory || directory !== projectDirectory) return null;
  return { ...source, directory, historySource: physicalSource(source.historySource) };
}
function unavailable(inst: NativeHistoryInstance): {
  reason: NativeHistoryUnavailable;
  detail: string | null;
} | null {
  if (!inst.enabled) return { reason: "instanceDisabled", detail: null };
  if (inst.history.kind === "unsupported")
    return {
      reason: inst.resume.kind === "unsupported" ? "historyUnsupported" : "resumeOnly",
      detail: inst.history.reason,
    };
  const layers = inst.readiness;
  if (layers.installed.state !== "yes" || layers.operation.state === "no")
    return { reason: "instanceNotReady", detail: null };
  return null;
}
export function readNativeImport(store: EnvironmentStore, key: string) {
  const row = store.db
    .query<{ thread: string; data: string }, [string]>(
      "SELECT thread,data FROM native_imports WHERE key=?",
    )
    .get(key);
  return row
    ? {
        threadId: v.parse(ThreadIdSchema, row.thread),
        ...v.parse(mappingSchema, JSON.parse(row.data)),
      }
    : null;
}
export function readNativeImportForThread(store: EnvironmentStore, threadId: ThreadId) {
  const row = store.db
    .query<{ key: string }, [string]>("SELECT key FROM native_imports WHERE thread=?")
    .get(threadId);
  const mapping = row && readNativeImport(store, row.key);
  if (!row || !mapping) return null;
  const messages = store.db
    .query<{ native: string; message: string; data: string }, [string]>(
      "SELECT native,message,data FROM native_import_messages WHERE key=? ORDER BY position",
    )
    .all(row.key)
    .map((m) => ({
      nativeId: m.native,
      messageId: m.message,
      ...v.parse(
        v.strictObject({ role: v.picklist(["user", "assistant"]), at: v.nullable(v.number()) }),
        JSON.parse(m.data),
      ),
    }));
  return { key: row.key, ...mapping, messages };
}

export class NativeSessionImports {
  private readonly bindings: SessionBindings;
  constructor(
    private readonly store: EnvironmentStore,
    private readonly host: NativeHistoryHost,
    private readonly bounds: NativeImportBounds = NATIVE_IMPORT_LIMITS,
  ) {
    this.bindings = new SessionBindings(store, "");
  }
  private project(actor: LocalActor, projectId: ProjectId) {
    const project = readProject(this.store.db, projectId);
    return project &&
      project.environmentId === actor.environmentId &&
      actor.environmentId === this.store.writer.environmentId
      ? projectDirectory(this.store, projectId)
      : null;
  }
  private scope(inst: NativeHistoryInstance, projectId: ProjectId) {
    return sha(canonicalJson([inst.instanceId, projectId, inst.directory]));
  }
  private row(
    inst: NativeHistoryInstance,
    projectId: ProjectId,
    account: string,
    session: NativeDiscoveredSession,
  ): NativeSessionRow | null {
    if (physicalDirectory(session.directory)?.realPath !== inst.directory) return null;
    const source: NativeSessionSource = {
      projectId,
      instanceId: inst.instanceId,
      account,
      directory: inst.directory,
      historySource: physicalSource(session.historySource),
      nativeSessionId: session.nativeSessionId,
    };
    return {
      source,
      family: inst.family,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      threadId: readNativeImport(this.store, nativeSourceKey(source))?.threadId ?? null,
    };
  }

  /** One call is one scan. It pages the native source until a bound, the end or a repeated cursor. */
  async listNativeSessions({
    principal,
    commandId,
    projectId,
    instanceId,
    cursor,
  }: ListPayload & { principal: LocalActor; commandId: CommandId }): Promise<CommandReceipt> {
    const target = { kind: "project" as const, projectId };
    const allowed = () => principal.allows("thread.view", target);
    const directory = allowed() ? this.project(principal, projectId) : null;
    if (!directory) return reject(commandId, "notFound");
    const inst = await this.host.instance(principal, projectId, instanceId);
    if (!inst || !allowed() || inst.directory !== directory) return reject(commandId, "notFound");
    const listed = (listing: NativeSessionListing): CommandReceipt => ({
      kind: "accepted",
      commandId,
      result: {
        kind: "nativeSessionsListed",
        projectId,
        directory,
        instanceId,
        displayName: inst.displayName,
        family: inst.family,
        listing,
      },
    });
    const refusal = unavailable(inst);
    if (refusal) return listed({ kind: "unavailable", ...refusal });
    const scope = this.scope(inst, projectId);
    let native: string | null = null,
      offset = 0;
    if (cursor !== null) {
      let decoded: unknown = null;
      try {
        decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
      } catch {
        /* A cursor this environment did not issue is expired. */
      }
      const parsed = v.safeParse(cursorSchema, decoded);
      if (!parsed.success || parsed.output.scope !== scope)
        return { kind: "rejected", commandId, failure: { kind: "cursorExpired" } };
      ({ native, offset } = parsed.output);
    }
    const wrap = (next: string | null, skip: number) =>
      Buffer.from(JSON.stringify({ scope, native: next, offset: skip }), "utf8").toString(
        "base64url",
      );
    const sessions: NativeSessionRow[] = [],
      seen = new Set<string | null>([native]);
    let skipped = 0,
      bytes = 0,
      account: string | null = null;
    while (true) {
      const page = await inst.discover({ cursor: native, session: null });
      if (!allowed() || !inst.current()) return reject(commandId, "notFound");
      if (page.kind === "rejected" || page.value.kind !== "sessions") {
        if (!sessions.length && cursor === null)
          return listed({
            kind: "unavailable",
            reason:
              page.kind === "rejected" && page.reason === "notAuthenticated"
                ? "accountUnverified"
                : page.kind === "rejected" && page.reason === "unsupported"
                  ? "historyUnsupported"
                  : "discoveryFailed",
            detail: page.kind === "rejected" ? page.message : null,
          });
        return listed({ kind: "available", sessions, coverage: "partial", skipped, next: null });
      }
      const value = page.value;
      if (account !== null && account !== value.account)
        return listed({ kind: "available", sessions, coverage: "partial", skipped, next: null });
      account = value.account;
      skipped += value.skipped;
      bytes += value.scannedBytes;
      const rows = value.sessions.slice(offset);
      for (const [index, session] of rows.entries()) {
        if (sessions.length >= this.bounds.sessionsPerScan)
          return listed({
            kind: "available",
            sessions,
            coverage: "partial",
            skipped,
            next: wrap(native, offset + index),
          });
        const row = this.row(inst, projectId, value.account, session);
        if (row) sessions.push(row);
      }
      offset = 0;
      if (value.next === null)
        return listed({ kind: "available", sessions, coverage: "complete", skipped, next: null });
      // A source that hands back a cursor it already issued can never finish.
      if (seen.has(value.next))
        return listed({ kind: "available", sessions, coverage: "partial", skipped, next: null });
      seen.add(value.next);
      native = value.next;
      if (bytes >= this.bounds.bytesPerScan || sessions.length >= this.bounds.sessionsPerScan)
        return listed({
          kind: "available",
          sessions,
          coverage: "partial",
          skipped,
          next: wrap(native, 0),
        });
    }
  }

  private async history(inst: NativeHistoryInstance, source: NativeSessionSource) {
    const kept: NativeDiscoveredMessage[] = [],
      ids = new Set<string>(),
      seen = new Set<string | null>([null]);
    let cursor: string | null = null,
      skipped = 0,
      omitted = 0,
      bytes = 0,
      coverage: "complete" | "partial" = "complete",
      session: NativeDiscoveredSession | null = null;
    while (true) {
      const page = await inst.discover({ cursor, session: source.nativeSessionId });
      if (page.kind === "rejected" || page.value.kind !== "messages")
        return session ? { session, kept, skipped, omitted, coverage: "partial" as const } : null;
      const value = page.value;
      if (
        value.account !== source.account ||
        value.session.nativeSessionId !== source.nativeSessionId ||
        physicalDirectory(value.session.directory)?.realPath !== source.directory ||
        physicalSource(value.session.historySource) !== source.historySource
      )
        return null;
      session = value.session;
      skipped += value.skipped;
      bytes += value.scannedBytes;
      for (const message of value.messages) {
        if (!message.id || ids.has(message.id)) {
          skipped++;
          continue;
        }
        ids.add(message.id);
        // A client cannot install a row larger than one subscription page, so such text stays in the native source.
        if (Buffer.byteLength(JSON.stringify(message.text)) > this.bounds.bytesPerMessage) {
          omitted++;
          continue;
        }
        kept.push(message);
        if (kept.length > this.bounds.messagesPerSession) {
          kept.shift();
          omitted++;
        }
      }
      if (value.next === null) break;
      if (seen.has(value.next) || bytes >= this.bounds.bytesPerScan) {
        coverage = "partial";
        break;
      }
      seen.add(value.next);
      cursor = value.next;
    }
    if (omitted) coverage = "partial";
    return { session, kept, skipped, omitted, coverage };
  }
  private continuation(
    inst: NativeHistoryInstance,
    source: NativeSessionSource,
    threadId: ThreadId,
  ): NativeContinuation {
    const saved = readImportedSessionSource(this.store, threadId);
    const mode = readThread(this.store.db, threadId)?.requestedMode;
    const startable = inst.startable(mode);
    const refuse = (
      reason: Extract<NativeContinuation["choice"], { kind: "unavailable" }>["reason"],
    ) => ({ kind: "unavailable" as const, reason });
    const choice: NativeContinuation["choice"] = !inst.enabled
      ? refuse("targetDisabled")
      : startable === "modeOverCeiling"
        ? refuse("modeOverCeiling")
        : startable === "notReady"
          ? refuse("targetNotReady")
          : inst.resume.kind === "unsupported" || !inst.identity || !inst.model
            ? refuse("resumeUnsupported")
            : !saved ||
                saved.instanceId !== inst.instanceId ||
                saved.account !== inst.identity.account ||
                saved.continuationKey !== inst.identity.continuationKey ||
                saved.checkout !== inst.directory ||
                source.account !== inst.identity.account
              ? refuse("identityChanged")
              : { kind: "nativeResume", nativeSessionId: saved.nativeSessionId };
    return {
      source,
      target: {
        instanceId: inst.instanceId,
        family: inst.family,
        account: inst.identity?.account ?? null,
        model: inst.model,
        readiness: inst.readiness,
        permission: inst.permission,
      },
      choice,
    };
  }

  async importNativeSession({
    principal,
    commandId,
    projectId,
    source,
    expectedBinding,
    requestedMode,
  }: ImportPayload & { principal: LocalActor; commandId: CommandId }): Promise<ImportResult> {
    const store = this.store,
      target = { kind: "project" as const, projectId },
      method = REQUEST_METHODS.importNativeSession,
      context = { actor: principal, commandId, transaction: store };
    const payload: ImportPayload = {
      projectId,
      source,
      expectedBinding,
      ...(requestedMode !== undefined ? { requestedMode } : {}),
    };
    const refused = (kind: Parameters<typeof reject>[1]): ImportResult => ({
      receipt: reject(commandId, kind),
      imported: null,
    });
    const replay = (receipt: CommandReceipt): ImportResult => ({
      receipt,
      imported:
        receipt.kind === "accepted" && receipt.result.kind === "nativeSessionImported"
          ? receipt.result
          : null,
    });
    const prior = checkCommand(context, method, payload, target);
    if (prior.receipt) return replay(prior.receipt);
    const directory = this.project(principal, projectId);
    if (!directory || source.projectId !== projectId) return refused("notFound");
    const inst = await this.host.instance(principal, projectId, source.instanceId);
    if (!inst || inst.directory !== directory) return refused("notFound");
    const canonical = canonicalNativeSource(source, directory);
    if (!canonical) return refused("notFound");
    const key = nativeSourceKey(canonical);
    const readable = !unavailable(inst);
    const history = readable ? await this.history(inst, canonical) : null;
    if (!history && !readNativeImport(store, key))
      return refused(readable ? "notFound" : "invalidState");
    await store.services.nativeImportHooks.beforeSourceInsert?.(key, commandId);
    const committed: { value: { threadId: ThreadId; version: ObjectVersion } | null } = {
      value: null,
    };
    const receipt = recordCommand(context, method, payload, target, () => {
      if (!inst.current() || this.project(principal, projectId) !== directory)
        return reject(commandId, "invalidState");
      const existing = readNativeImport(store, key);
      const title =
        history?.session.title ??
        history?.kept.find((m) => m.role === "user")?.text.slice(0, 120) ??
        existing?.title ??
        "Imported session";
      let threadId: ThreadId, version: ObjectVersion;
      if (existing) {
        threadId = existing.threadId;
        version = existing.version;
        if (!Bun.deepEquals(this.bindings.get(threadId), expectedBinding))
          return reject(commandId, "invalidState");
      } else {
        if (expectedBinding !== null || !history) return reject(commandId, "invalidState");
        const project = readProject(store.db, projectId);
        if (!project?.root) return reject(commandId, "notFound");
        threadId = v.parse(ThreadIdSchema, crypto.randomUUID());
        version = v.parse(ObjectVersionSchema, "1");
        const thread = v.parse(ThreadSchema, {
          id: threadId,
          projectId,
          worktreeId: null,
          title,
          ...(requestedMode ? { requestedMode } : {}),
          version: "1",
          lineage: { kind: "root" },
          lifecycle: {
            archivedAt: null,
            state: {
              kind: "active",
              pinnedAt: null,
              pinPosition: null,
              manualPosition: null,
              snoozedUntil: null,
            },
          },
          directory: {
            kind: "projectRoot",
            directoryId: project.root.directoryId,
            generation: project.root.generation,
          },
        });
        if (threadDirectory(store, thread) !== directory) return reject(commandId, "invalidState");
        store.db.run("INSERT INTO threads VALUES(?,?)", [threadId, JSON.stringify(thread)]);
        store.sync.record([{ objectType: "thread", value: thread }]);
      }
      // The identity of a thread never moves to another source: the key is unique and so is the thread.
      let imported = 0,
        position =
          store.db
            .query<{ last: number | null }, [string]>(
              "SELECT MAX(position) last FROM native_import_messages WHERE key=?",
            )
            .get(key)?.last ?? 0;
      for (const native of history?.kept ?? []) {
        const messageId = `native-${sha(`${key}\n${native.id}`).slice(0, 40)}`;
        const added = store.db.run(
          "INSERT OR IGNORE INTO native_import_messages(key,native,position,message,data) VALUES(?,?,?,?,?)",
          [
            key,
            native.id,
            position + 1,
            messageId,
            JSON.stringify({ role: native.role, at: native.at }),
          ],
        ).changes;
        if (!added) continue;
        position++;
        imported++;
        const message = v.parse(MessageSchema, {
          id: messageId,
          threadId,
          roundId: null,
          author:
            native.role === "user"
              ? { kind: "person", id: principal.id }
              : { kind: "executor", id: canonical.instanceId },
          text: native.text,
          references: [],
          attachments: [],
          version: "1",
        });
        store.db.run("INSERT INTO messages VALUES(?,?)", [messageId, JSON.stringify(message)]);
        // One journal position per message keeps the thread in the native order.
        store.sync.record([{ objectType: "message", value: message }]);
      }
      if (existing && imported)
        version = v.parse(ObjectVersionSchema, String(BigInt(existing.version) + 1n));
      const mapping: v.InferOutput<typeof mappingSchema> = {
        source: canonical,
        family: inst.family,
        version,
        title,
        createdAt: history?.session.createdAt ?? existing?.createdAt ?? null,
        updatedAt: history?.session.updatedAt ?? existing?.updatedAt ?? null,
      };
      store.db.run(
        "INSERT INTO native_imports(key,thread,data) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
        [key, threadId, JSON.stringify(mapping)],
      );
      // A read-only import keeps its source mapping without a resumable identity.
      if (!existing && inst.identity && inst.model && inst.identity.account === canonical.account)
        saveImportedSessionSource(store, threadId, {
          family: inst.family,
          instanceId: inst.instanceId,
          account: inst.identity.account,
          continuationKey: inst.identity.continuationKey,
          checkout: directory,
          nativeSessionId: canonical.nativeSessionId,
          model: inst.model,
        });
      committed.value = { threadId, version };
      return {
        kind: "nativeSessionImported",
        threadId,
        source: canonical,
        family: inst.family,
        version,
        imported,
        skipped: history?.skipped ?? 0,
        history: {
          coverage: history?.coverage ?? "partial",
          omitted: history?.omitted ?? 0,
        },
        continuation: this.continuation(inst, canonical, threadId),
      };
    });
    const done = committed.value;
    if (done) store.services.nativeImportHooks.committed?.(key, done.threadId, done.version);
    return replay(receipt);
  }
}
