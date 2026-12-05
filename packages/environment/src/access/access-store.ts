import type { Database } from "bun:sqlite";
import { randomInt } from "node:crypto";
import * as v from "valibot";
import {
  DeviceKeyIdSchema,
  AccessChangeSchema,
  AccessGrantIdSchema,
  CommandIdSchema,
  CommandReceiptSchema,
  DEFAULT_DEVICE_PERMISSIONS,
  DeviceKeySchema,
  DevicePrincipalSchema,
  PairingClaimIdSchema,
  PairingInviteIdSchema,
  PermissionGrantSchema,
  PrincipalIdSchema,
  PAIRING_LIMITS,
  DEVICE_LIMITS,
  canonicalJson,
  keyRenewalProofText,
  type AccessGrantId,
  type AuthorizationTarget,
  type CommandId,
  type CommandReceipt,
  type DeviceKey,
  type DeviceId,
  type DeviceKeyId,
  type DeviceSummary,
  type EnvironmentIdentity,
  type PendingApplication,
  type ReachOrigin,
  type PairingInviteId,
  type PairingRequest,
  type PairingRequestId,
  type PermissionGrant,
  type PermissionItem,
  type PermissionMode,
  type PrincipalId,
  type ProjectId,
  type ThreadId,
  type RequestResult,
  type SessionAuthorized,
  type SignedRequest,
} from "@kraka/protocol";
import {
  createPairingInvite,
  transitionPairing,
  type PairingEvent,
  type PairingState,
  type PairingStore,
  type TrustedHostPairing,
  type UpgradeInput,
} from "./pairing";
import {
  applicationFacts,
  applicationPageOrigin,
  defaultDeviceLabel,
  devicePageOrigin,
  deviceRegistryTables,
  hostFamily,
  markSeen,
  readFacts,
  readHostSettings,
  recordApplication,
  verifyKeyProof,
  writeFacts,
  writeHostSettings,
  type ApplicantSeen,
  type DeviceFamily,
  type HostSettings,
} from "./device-registry";

type Principal = v.InferOutput<typeof DevicePrincipalSchema>;
export type DeviceActor = { principal: Principal; deviceKey: DeviceKey };
type Target = AuthorizationTarget;
type Change = v.InferOutput<typeof AccessChangeSchema>;
type GrantActor = Extract<PermissionGrant["grantedBy"], { kind: "device" }>;
type HostInput = Parameters<TrustedHostPairing["confirm"]>[0];
type Decision = (detail: {
  operation: "bootstrap" | "recover" | "localUser" | "environment.upgrade";
  environment: EnvironmentIdentity;
  deviceId: DeviceId;
  keyId: DeviceKeyId;
  publicKey: string;
}) => Promise<boolean>;
export interface HostDecision {
  present(): Promise<boolean>;
  approve: Decision;
}
type StoredInvite = { body: string };
const uuid = <T extends v.GenericSchema>(schema: T) => v.parse(schema, crypto.randomUUID());
const rank = { ask: 0, edits: 1, open: 2 };
const environmentWide: ReadonlySet<PermissionItem> = new Set([
  "thread.view",
  "thread.send",
  "thread.reply",
  "term.view",
  "term.input",
  "workspace.change",
  "owner.decide",
]);
const sameTarget = (a: Target, b: Target) => canonicalJson(a) === canonicalJson(b);
const issuer = (p: Principal): GrantActor => ({
  kind: "device",
  deviceId: p.deviceId,
  principalId: p.id,
});
type Failure = Extract<CommandReceipt, { kind: "rejected" }>["failure"];
class Rejected extends Error {
  constructor(readonly failure: Failure) {
    super(failure.kind);
  }
}
function refuse(
  kind: "notFound" | "idConflict" | "invalidState" | "cursorExpired" | "unsupported",
): never {
  throw new Rejected({ kind });
}
export type AccessNotification =
  | { kind: "selected"; inviteId: PairingInviteId }
  | { kind: "revoked"; deviceId: DeviceId; keyId: DeviceKeyId }
  | { kind: "grantsChanged" }
  | { kind: "inviteEnded"; inviteId: PairingInviteId }
  | { kind: "applicationRejected"; requestId: PairingRequestId; deviceId: DeviceId };
export type PairingChange = {
  serial: number;
  inviteId: PairingInviteId;
  requestId: PairingRequestId | null;
  change: "applied" | "approved" | "rejected" | "completed" | "cancelled" | "invited";
};
type LiveAccess = {
  sessions: () => SessionAuthorized[];
  notify: (event: AccessNotification) => void;
};
const offline: LiveAccess = { sessions: () => [], notify() {} };
const ownerOnly: ReadonlySet<string> = new Set([
  "device.list",
  "device.rename",
  "device.pairing.reject",
  "device.pairing.listPending",
  "device.invite",
]);

export const accessTables = `CREATE TABLE IF NOT EXISTS devices(device TEXT PRIMARY KEY,key TEXT NOT NULL UNIQUE,principal TEXT NOT NULL UNIQUE,person TEXT NOT NULL,key_data TEXT NOT NULL,first_owner INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS invites(id TEXT PRIMARY KEY,body TEXT NOT NULL,permissions TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS applications(id TEXT PRIMARY KEY,invite TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS objects(kind TEXT NOT NULL,id TEXT NOT NULL,parent TEXT,PRIMARY KEY(kind,id));
      CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY, principal TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS changes(body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS changes_recipient ON changes(json_extract(body,'$.change.grant.principalId'));
      CREATE INDEX IF NOT EXISTS changes_revoked_grant ON changes(json_extract(body,'$.change.grantId'));
      CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY,principal TEXT NOT NULL,intent TEXT NOT NULL,body TEXT NOT NULL);
      ${deviceRegistryTables}`;

export class AccessStore implements PairingStore {
  readonly target: Extract<Target, { kind: "environment" }>;
  private readonly pages = new Map<string, { scope: string; offset: number }>();
  live: LiveAccess = offline;
  pairedDevicesFullAccess: () => boolean = () => false;
  origins: () => readonly ReachOrigin[] = () => [];
  private readonly connected = new Map<DeviceId, number>();
  private devicesRevision = 0;
  private pairingSerial = 0;
  private readonly pairingLog: PairingChange[] = [];
  constructor(
    readonly db: Database,
    readonly identity: EnvironmentIdentity,
    readonly now = Date.now,
  ) {
    this.target = { kind: "environment", environmentId: identity.id };
  }
  visibilityGeneration(principal: PrincipalId) {
    const change = this.db
      .query<{ revision: string }, [string, string]>(`
      SELECT CAST(COALESCE(MAX(rowid),0) AS TEXT) AS revision FROM changes
      WHERE json_extract(body,'$.change.grant.principalId')=?
         OR json_extract(body,'$.change.grantId') IN (
           SELECT json_extract(body,'$.change.grant.id') FROM changes
           WHERE json_extract(body,'$.change.grant.principalId')=?
         )`)
      .get(principal, principal);
    if (!change) throw Error("Cannot read the principal's visibility generation");
    return JSON.stringify([principal, change.revision]);
  }
  provisionProject(project: ProjectId) {
    this.db.run("INSERT OR IGNORE INTO objects VALUES('project',?,NULL)", [project]);
  }
  provisionThread(thread: ThreadId, project: ProjectId) {
    this.lineage({ kind: "project", projectId: project });
    this.db.run("INSERT INTO objects VALUES('thread',?,?)", [thread, project]);
  }
  ensureThread(thread: ThreadId, project: ProjectId) {
    const parent = this.db.query<{ parent: string }, [string]>(
      "SELECT parent FROM objects WHERE kind='thread' AND id=?",
    );
    const known = parent.get(thread);
    if (known) return known.parent === project;
    return this.db
      .transaction(() => {
        const concurrent = parent.get(thread);
        if (concurrent) return concurrent.parent === project;
        this.provisionProject(project);
        this.provisionThread(thread, project);
        return true;
      })
      .immediate();
  }
  private lineage(target: Target): Target[] {
    if (target.kind === "environment") {
      if (!sameTarget(target, this.target)) refuse("notFound");
      return [this.target];
    }
    const project =
      target.kind === "project"
        ? target.projectId
        : this.db
            .query<{ parent: ProjectId }, [string]>(
              "SELECT parent FROM objects WHERE kind='thread' AND id=?",
            )
            .get(target.threadId)?.parent;
    if (
      !project ||
      !this.db.query("SELECT 1 FROM objects WHERE kind='project' AND id=?").get(project)
    )
      refuse("notFound");
    return target.kind === "project"
      ? [target, this.target]
      : [target, { kind: "project", projectId: project }, this.target];
  }
  device(id: DeviceId): DeviceActor | null {
    const row = this.db
      .query<{ person: string; key_data: string }, [string]>(
        "SELECT person,key_data FROM devices WHERE device=?",
      )
      .get(id);
    return row
      ? {
          principal: v.parse(DevicePrincipalSchema, JSON.parse(row.person)),
          deviceKey: v.parse(DeviceKeySchema, JSON.parse(row.key_data)),
        }
      : null;
  }
  private usable(actor: DeviceActor | null, key?: DeviceKeyId): actor is DeviceActor {
    return (
      !!actor &&
      (!key || actor.deviceKey.id === key) &&
      actor.deviceKey.state.kind === "usable" &&
      this.now() < actor.deviceKey.state.expiresAt
    );
  }
  environmentOwner() {
    const row = this.db
      .query<{ device: DeviceId }, []>(
        "SELECT device FROM devices WHERE first_owner=1 ORDER BY rowid LIMIT 1",
      )
      .get();
    const owner = row && this.device(row.device);
    if (!owner) throw Error("Environment owner unavailable");
    return owner.principal.ownerId;
  }
  registeredOwner(deviceId: DeviceId, keyId: DeviceKeyId, publicKey: string) {
    const device = this.device(deviceId);
    return this.usable(device, keyId) &&
      device.deviceKey.publicKey === publicKey &&
      this.isOwner(deviceId)
      ? device
      : null;
  }
  private lifted(principal: PrincipalId, grants: PermissionGrant[]): PermissionGrant[] {
    if (
      !this.pairedDevicesFullAccess() ||
      !this.db.query("SELECT 1 FROM devices WHERE principal=? AND first_owner=0").get(principal)
    )
      return grants;
    return [
      ...grants,
      ...grants.flatMap((g) =>
        g.target.kind === "project" && environmentWide.has(g.permission)
          ? [{ ...g, target: this.target, inheritance: "children" as const }]
          : [],
      ),
    ];
  }
  private grants(principal?: PrincipalId, everyGrant = false) {
    const rows = principal
      ? this.db
          .query<StoredInvite, [string]>(
            everyGrant || this.pairedDevicesFullAccess()
              ? "SELECT body FROM grants WHERE principal=? ORDER BY rowid"
              : "SELECT body FROM grants WHERE principal=? AND id NOT IN (SELECT grant_id FROM pairing_grants) ORDER BY rowid",
          )
          .all(principal)
      : this.db.query<StoredInvite, []>("SELECT body FROM grants ORDER BY rowid").all();
    return rows.map((r) => v.parse(PermissionGrantSchema, JSON.parse(r.body)));
  }
  ceiling(
    principal: PrincipalId,
    target: Target,
    permission: PermissionItem,
    children = false,
  ): PermissionMode | null {
    const chain = this.lineage(target);
    let best: PermissionMode | null = null;
    for (const g of this.lifted(principal, this.grants(principal))) {
      if (
        g.permission !== permission ||
        !chain.some((t) => sameTarget(t, g.target)) ||
        (g.inheritance !== "children" && (children || !sameTarget(g.target, target)))
      )
        continue;
      if (best === null || rank[g.modeCeiling] > rank[best]) best = g.modeCeiling;
    }
    return best;
  }
  private require(
    principal: PrincipalId,
    target: Target,
    permission: PermissionItem,
    children = false,
  ) {
    const ceiling = this.ceiling(principal, target, permission, children);
    if (!ceiling) throw new Rejected({ kind: "missingPermission", permission, target });
    return ceiling;
  }
  private change(
    commandId: CommandId,
    actorId: PrincipalId,
    target: Target,
    change: Change["change"],
  ) {
    this.db.run("INSERT INTO changes VALUES(?)", [
      JSON.stringify({ commandId, actorId, target, at: this.now(), change } satisfies Change),
    ]);
  }
  private grant(g: PermissionGrant, commandId: CommandId, actor: PrincipalId) {
    this.db.run("INSERT INTO grants VALUES(?,?,?)", [g.id, g.principalId, JSON.stringify(g)]);
    this.change(commandId, actor, g.target, { kind: "granted", grant: g });
  }
  private insertDevice(principal: Principal, key: DeviceKey, first: boolean) {
    this.db.run("INSERT INTO devices VALUES(?,?,?,?,?,?)", [
      principal.deviceId,
      key.id,
      principal.id,
      JSON.stringify(principal),
      JSON.stringify(key),
      Number(first),
    ]);
  }
  async confirm(
    request: HostInput,
    decision: HostDecision,
    family: DeviceFamily = hostFamily(),
  ): Promise<"registered" | "alreadyRegistered" | "denied"> {
    const input = {
      ...request,
      keyId:
        request.keyId ?? this.device(request.deviceId)?.deviceKey.id ?? uuid(DeviceKeyIdSchema),
    };
    if (
      canonicalJson(input.environment) !== canonicalJson(this.identity) ||
      !(await decision.present()) ||
      !(await decision.approve({ ...input, operation: input.kind }))
    )
      return "denied";
    try {
      const point = Buffer.from(input.publicKey, "base64url");
      if (point.length !== 65 || point[0] !== 4 || point.toString("base64url") !== input.publicKey)
        return "denied";
      await crypto.subtle.importKey("raw", point, { name: "ECDSA", namedCurve: "P-256" }, false, [
        "verify",
      ]);
    } catch {
      return "denied";
    }
    return this.db
      .transaction(() => {
        const existing = this.device(input.deviceId);
        if (existing)
          return this.usable(existing, input.keyId) &&
            existing.deviceKey.publicKey === input.publicKey &&
            this.isOwner(input.deviceId)
            ? ("alreadyRegistered" as const)
            : ("denied" as const);
        const owners = this.db
          .query<{ device: DeviceId }, []>(
            "SELECT device FROM devices WHERE first_owner=1 ORDER BY rowid",
          )
          .all();
        if (
          input.kind !== "localUser" &&
          ((input.kind === "bootstrap") !== !owners.length ||
            owners.some((o) => this.usable(this.device(o.device))))
        )
          return "denied" as const;
        if (this.db.query("SELECT 1 FROM devices WHERE key=?").get(input.keyId))
          return "denied" as const;
        const principalId = uuid(PrincipalIdSchema);
        const ownerId = owners[0]
          ? (this.device(owners[0].device) ?? refuse("invalidState")).principal.ownerId
          : principalId;
        const principal: Principal = {
          id: principalId,
          kind: "device",
          deviceId: input.deviceId,
          ownerId,
        };
        this.insertDevice(
          principal,
          {
            id: input.keyId,
            deviceId: input.deviceId,
            publicKey: input.publicKey,
            state: { kind: "usable", expiresAt: this.now() + PAIRING_LIMITS.deviceKeyMs },
          },
          true,
        );
        writeFacts(this.db, input.deviceId, {
          ...family,
          label: defaultDeviceLabel(family),
          createdAt: this.now(),
          pairedThrough: null,
        });
        this.devicesRevision++;
        const command = uuid(CommandIdSchema);
        for (const permission of DEFAULT_DEVICE_PERMISSIONS)
          this.grant(
            {
              id: uuid(AccessGrantIdSchema),
              principalId,
              target: this.target,
              permission,
              inheritance: "children",
              modeCeiling: "open",
              grantedBy: issuer(principal),
            },
            command,
            ownerId,
          );
        return "registered" as const;
      })
      .immediate();
  }
  isOwner(device: DeviceId) {
    return !!this.db.query("SELECT 1 FROM devices WHERE first_owner=1 AND device=?").get(device);
  }
  async grantOwnerUpgrade(
    input: UpgradeInput,
    decision: HostDecision,
  ): Promise<AccessGrantId | null> {
    const prior = this.device(input.deviceId);
    if (
      input.environmentId !== this.identity.id ||
      !this.usable(prior, input.keyId) ||
      !this.isOwner(input.deviceId) ||
      !(await decision.present()) ||
      !(await decision.approve({
        ...input,
        operation: "environment.upgrade",
        environment: this.identity,
        publicKey: prior.deviceKey.publicKey,
      }))
    )
      return null;
    return this.db
      .transaction(() => {
        const actor = this.device(input.deviceId);
        if (!this.isOwner(input.deviceId) || !this.usable(actor, input.keyId)) return null;
        const intent = canonicalJson({
          method: "host.grantOwnerUpgrade",
          environmentId: input.environmentId,
          deviceId: input.deviceId,
          keyId: input.keyId,
        });
        const old = this.receipt(input.commandId, actor.principal.id, intent);
        if (old?.kind === "accepted" && old.result.kind === "accessChanged")
          return old.result.grantId;
        const grantId = uuid(AccessGrantIdSchema);
        this.grant(
          {
            id: grantId,
            principalId: actor.principal.id,
            target: this.target,
            permission: "environment.upgrade",
            inheritance: "targetOnly",
            modeCeiling: "open",
            grantedBy: issuer(actor.principal),
          },
          input.commandId,
          actor.principal.ownerId,
        );
        this.save(actor.principal.id, intent, {
          kind: "accepted",
          commandId: input.commandId,
          result: { kind: "accessChanged", grantId },
        });
        return grantId;
      })
      .immediate();
  }
  private receipt(id: CommandId, principal: PrincipalId, intent: string) {
    const row = this.db
      .query<{ principal: string; intent: string; body: string }, [string]>(
        "SELECT principal,intent,body FROM receipts WHERE id=?",
      )
      .get(id);
    if (!row) return null;
    if (row.principal !== principal || row.intent !== intent) refuse("idConflict");
    return v.parse(CommandReceiptSchema, JSON.parse(row.body));
  }
  private save(principal: PrincipalId, intent: string, receipt: CommandReceipt) {
    this.db.run("INSERT INTO receipts VALUES(?,?,?,?)", [
      receipt.commandId,
      principal,
      intent,
      JSON.stringify(receipt),
    ]);
  }
  invitation(id: PairingInviteId): PairingState | null {
    const row = this.db
      .query<StoredInvite, [string]>("SELECT body FROM invites WHERE id=?")
      .get(id);
    return row ? JSON.parse(row.body) : null;
  }
  async read(id: PairingInviteId) {
    return this.invitation(id);
  }
  async create(invite: Extract<PairingState, { kind: "open" }>) {
    return this.insertInvite(invite) ? ("created" as const) : ("alreadyExists" as const);
  }
  private insertInvite(
    invite: Extract<PairingState, { kind: "open" }>,
    available: readonly PermissionItem[] = DEFAULT_DEVICE_PERMISSIONS,
  ) {
    return (
      this.db.run("INSERT OR IGNORE INTO invites VALUES(?,?,?)", [
        invite.inviteId,
        JSON.stringify(invite),
        JSON.stringify(available),
      ]).changes === 1
    );
  }
  private write(before: PairingState, event: PairingEvent, now: number) {
    const result = transitionPairing(before, event, now);
    if (result.state !== before)
      this.db.run("UPDATE invites SET body=? WHERE id=?", [
        JSON.stringify(result.state),
        before.inviteId,
      ]);
    if (event.kind === "apply" && result.kind === "ok" && result.state !== before)
      this.db.run("INSERT INTO applications VALUES(?,?)", [
        event.pending.requestId,
        before.inviteId,
      ]);
    if (result.state !== before && result.state.kind === "consumed") {
      const { completed, grants, selection } = result.state;
      this.insertDevice(completed.principal, completed.deviceKey, false);
      const facts = applicationFacts(this.db, completed.requestId);
      const family = facts ?? { platform: "unknown" as const, browser: "unknown" as const };
      writeFacts(this.db, completed.principal.deviceId, {
        ...family,
        label: facts?.label ?? defaultDeviceLabel(family),
        createdAt: now,
        pairedThrough: facts?.origin ?? null,
      });
      const pageOrigin = applicationPageOrigin(this.db, completed.requestId);
      if (pageOrigin)
        this.db.run("INSERT OR REPLACE INTO device_page_origins VALUES(?,?)", [
          completed.principal.deviceId,
          pageOrigin,
        ]);
      const cmd = uuid(CommandIdSchema);
      for (const grant of grants) {
        this.grant(grant, cmd, selection.approvedBy.principalId);
        if (grant.target.kind === "environment")
          this.db.run("INSERT OR IGNORE INTO pairing_grants VALUES(?)", [grant.id]);
      }
      this.devicesRevision++;
      this.logPairing(before.inviteId, completed.requestId, "completed");
    }
    return result;
  }
  async apply(id: PairingInviteId, event: Parameters<PairingStore["apply"]>[1], now: number) {
    return this.db
      .transaction(() => {
        const state = this.invitation(id);
        if (!state) return null;
        if (event.kind !== "exchange") return this.write(state, event, now);
        const { exchange } = event;
        const actor =
          state.kind === "selected" ? this.device(state.selection.approvedBy.deviceId) : null;
        const authority =
          state.kind === "selected" &&
          this.usable(actor) &&
          actor.principal.id === state.selection.approvedBy.principalId &&
          this.ceiling(actor.principal.id, state.target, "access.give")
            ? {
                actor: issuer(actor.principal),
                target: state.target,
                inheritable: state.selection.rights.flatMap((r) => {
                  const ceiling = this.ceiling(
                    actor.principal.id,
                    state.target,
                    r.permission,
                    true,
                  );
                  return ceiling ? [{ permission: r.permission, ceiling }] : [];
                }),
              }
            : null;
        const current = this.device(exchange.deviceId)?.deviceKey ?? null;
        const collision = this.db
          .query("SELECT 1 FROM devices WHERE key=?")
          .get(exchange.deviceKeyId);
        return this.write(
          state,
          {
            ...event,
            verified: event.verified && !(state.kind !== "consumed" && (current || collision)),
            authority,
            currentKey: current,
          },
          now,
        );
      })
      .immediate();
  }
  application(request: PairingRequest, seen: ApplicantSeen = { origin: null }) {
    return this.db
      .transaction(() => {
        const state = this.invitation(request.inviteId);
        if (
          !state ||
          request.environmentId !== this.identity.id ||
          !sameTarget(request.target, state.target) ||
          request.requestedPermissions.some((p) => p === "environment.upgrade") ||
          new Set(request.requestedPermissions).size !== request.requestedPermissions.length
        )
          return "invalidProof" as const;
        const offer = this.db
          .query<{ permissions: string }, [string]>("SELECT permissions FROM invites WHERE id=?")
          .get(state.inviteId);
        if (!offer) return "invalidProof" as const;
        const allowed: PermissionItem[] = JSON.parse(offer.permissions);
        const wanted =
          state.target.kind === "environment"
            ? request.requestedPermissions.filter((p) => allowed.includes(p))
            : request.requestedPermissions;
        if (!wanted.length) return "invalidProof" as const;
        const matching = this.byRequest(request.requestId);
        if (matching && matching.inviteId !== state.inviteId) return "invalidProof" as const;
        const prior = state.applications.find((a) => a.requestId === request.requestId);
        if (
          prior &&
          (applicationPageOrigin(this.db, request.requestId) !== (seen.pageOrigin ?? null) ||
            prior.deviceId !== request.deviceId ||
            prior.publicKey !== request.publicKey ||
            prior.permissions.length !== wanted.length ||
            !prior.permissions.every((p) => wanted.includes(p)))
        )
          return "invalidProof" as const;
        if (prior && state.kind === "consumed") return prior;
        if (!prior && state.kind === "open" && wanted.some((p) => !allowed.includes(p)))
          return "invalidProof" as const;
        let code = prior?.confirmationCode;
        while (!code) {
          const n = randomInt(1_000_000).toString().padStart(6, "0");
          if (!state.applications.some((a) => a.confirmationCode === n)) code = n;
        }
        const pending = prior ?? {
          kind: "pairing.pending" as const,
          environmentId: request.environmentId,
          inviteId: request.inviteId,
          requestId: request.requestId,
          deviceId: request.deviceId,
          publicKey: request.publicKey,
          target: state.target,
          permissions: [...wanted],
          confirmationCode: code,
        };
        const r = this.write(state, { kind: "apply", pending }, this.now());
        if (r.kind !== "ok") return r.reason;
        if (!prior) {
          recordApplication(this.db, request.requestId, request.label, seen, this.now());
          this.logPairing(state.inviteId, request.requestId, "applied");
        }
        return pending;
      })
      .immediate();
  }
  private byRequest(id: PairingRequestId) {
    const row = this.db
      .query<{ invite: PairingInviteId }, [string]>("SELECT invite FROM applications WHERE id=?")
      .get(id);
    return row ? this.invitation(row.invite) : null;
  }
  private page<T>(rows: T[], scope: string, after: string | null) {
    const page = after ? this.pages.get(after) : { scope, offset: 0 };
    if (!page || page.scope !== scope) refuse("cursorExpired");
    const items = rows.slice(page.offset, page.offset + 8);
    const offset = page.offset + items.length;
    const next = offset < rows.length ? crypto.randomUUID() : null;
    if (next) {
      if (this.pages.size >= 4096) {
        const first = this.pages.keys().next();
        if (!first.done) this.pages.delete(first.value);
      }
      this.pages.set(next, { scope, offset });
    }
    return { items, next };
  }
  revokeDevice(input: {
    actor: DeviceActor;
    deviceId: DeviceId;
    deviceKeyId?: DeviceKeyId | undefined;
    commandId: CommandId;
  }) {
    return this.command(input.actor, {
      method: "device.revoke",
      commandId: input.commandId,
      payload: {
        deviceId: input.deviceId,
        ...(input.deviceKeyId === undefined ? {} : { deviceKeyId: input.deviceKeyId }),
      },
    });
  }
  command(actor: DeviceActor, request: AccessCommand): CommandReceipt {
    const effects: AccessNotification[] = [];
    try {
      const receipt = this.db
        .transaction(() => {
          const current = this.device(actor.principal.deviceId);
          if (
            !this.usable(current, actor.deviceKey.id) ||
            current.principal.id !== actor.principal.id
          )
            refuse("invalidState");
          const principal = current.principal;
          if (ownerOnly.has(request.method) && !this.isOwner(principal.deviceId))
            throw new Rejected({
              kind: "missingPermission",
              permission: "access.give",
              target: this.target,
            });
          const target = this.commandTarget(request);
          const read =
            request.method === "thread.readHistory" || request.method === "subscription.openThread";
          const listing = request.method.includes(".list");
          this.require(principal.id, target, read ? "thread.view" : "access.give");
          if (!read && !listing) this.require(principal.id, this.target, "access.give");
          const intent = canonicalJson({
            method: request.method,
            payload: request.payload,
            target,
          });
          const query = request.method.includes(".list") || read;
          const old = this.receipt(request.commandId, principal.id, intent);
          if (old && !query) return old;
          const result = this.execute(principal, target, request, effects);
          const accepted = { kind: "accepted" as const, commandId: request.commandId, result };
          if (!old) this.save(principal.id, intent, accepted);
          return accepted;
        })
        .immediate();
      for (const e of effects) this.live.notify(e);
      return receipt;
    } catch (e) {
      if (e instanceof Rejected)
        return { kind: "rejected", commandId: request.commandId, failure: e.failure };
      throw e;
    }
  }
  private commandTarget(r: AccessCommand): Target {
    switch (r.method) {
      case "access.listGrants":
      case "access.listChanges":
      case "device.pairing.listInvites":
      case "device.pairing.listApplications":
      case "access.grant":
        return r.payload.target;
      case "device.pairing.invite":
        return { kind: "project", projectId: r.payload.projectId };
      case "device.pairing.cancel":
        return this.invitation(r.payload.inviteId)?.target ?? refuse("notFound");
      case "device.pairing.approve":
        return this.byRequest(r.payload.requestId)?.target ?? refuse("notFound");
      case "thread.readHistory":
      case "subscription.openThread":
        return { kind: "thread", threadId: r.payload.threadId };
      case "access.revoke": {
        const row = this.db
          .query<StoredInvite, [string]>("SELECT body FROM grants WHERE id=?")
          .get(r.payload.grantId);
        const first = row
          ? null
          : this.db
              .query<StoredInvite, [string]>(
                "SELECT body FROM changes WHERE json_extract(body,'$.change.grant.id')=? LIMIT 1",
              )
              .get(r.payload.grantId);
        return row
          ? v.parse(PermissionGrantSchema, JSON.parse(row.body)).target
          : first
            ? v.parse(AccessChangeSchema, JSON.parse(first.body)).target
            : refuse("notFound");
      }
      case "device.revoke":
      case "access.listSessions":
      case "device.list":
      case "device.rename":
      case "device.pairing.reject":
      case "device.pairing.listPending":
      case "device.invite":
        return this.target;
      default:
        return refuse("unsupported");
    }
  }
  private execute(
    principal: Principal,
    target: Target,
    r: AccessCommand,
    effects: AccessNotification[],
  ): RequestResult {
    const scope = canonicalJson([
      principal.id,
      r.method,
      target,
      "inviteId" in r.payload ? r.payload.inviteId : null,
    ]);
    switch (r.method) {
      case "access.listGrants": {
        const p = this.page(
          this.grants().filter((g) => sameTarget(g.target, target)),
          scope,
          r.payload.after,
        );
        return { kind: "grantsListed", grants: p.items, next: p.next };
      }
      case "access.listChanges": {
        const changes = this.db
          .query<StoredInvite, []>("SELECT body FROM changes ORDER BY rowid")
          .all()
          .map((row) => v.parse(AccessChangeSchema, JSON.parse(row.body)));
        const p = this.page(
          changes.filter((g) => sameTarget(g.target, target)),
          scope,
          r.payload.after,
        );
        return { kind: "accessChangesListed", changes: p.items, next: p.next };
      }
      case "device.pairing.listInvites": {
        const rows = this.db
          .query<{ id: PairingInviteId }, []>("SELECT id FROM invites ORDER BY rowid")
          .all()
          .flatMap((row) => {
            const s = this.invitation(row.id);
            return s &&
              sameTarget(s.target, target) &&
              (s.kind === "open" || s.kind === "selected") &&
              this.now() < s.expiresAt
              ? [{ inviteId: s.inviteId, target, expiresAt: s.expiresAt, kind: s.kind }]
              : [];
          });
        const p = this.page(rows, scope, r.payload.after);
        return { kind: "invitesListed", invites: p.items, next: p.next };
      }
      case "device.pairing.listApplications": {
        const s = this.invitation(r.payload.inviteId);
        if (!s || !sameTarget(s.target, target)) refuse("notFound");
        const p = this.page([...s.applications], scope, r.payload.after);
        return { kind: "applicationsListed", applications: p.items, next: p.next };
      }
      case "device.pairing.invite": {
        const invite = createPairingInvite(
          this.identity.id,
          uuid(PairingInviteIdSchema),
          target,
          this.now(),
        );
        const available = DEFAULT_DEVICE_PERMISSIONS.filter((p) =>
          this.ceiling(principal.id, target, p, true),
        );
        if (!available.length || !this.insertInvite(invite, available)) refuse("idConflict");
        return { kind: "pairingInvited", inviteId: invite.inviteId, expiresAt: invite.expiresAt };
      }
      case "device.pairing.approve": {
        const state = this.byRequest(r.payload.requestId) ?? refuse("notFound");
        const rights = r.payload.permissions.map((permission) => ({
          permission,
          ceiling: this.require(principal.id, target, permission, true),
        }));
        const result = this.write(
          state,
          {
            kind: "approve",
            selection: {
              ownerId: principal.ownerId,
              approvedBy: issuer(principal),
              rights,
              claimId: uuid(PairingClaimIdSchema),
              requestId: r.payload.requestId,
            },
            confirmationCode: r.payload.confirmationCode,
          },
          this.now(),
        );
        if (result.kind !== "ok") refuse("invalidState");
        effects.push({ kind: "selected", inviteId: state.inviteId });
        this.logPairing(state.inviteId, r.payload.requestId, "approved");
        return { kind: "actionAccepted" };
      }
      case "device.pairing.cancel": {
        const state = this.invitation(r.payload.inviteId) ?? refuse("notFound");
        if (this.write(state, { kind: "cancel" }, this.now()).kind !== "ok") refuse("invalidState");
        effects.push({ kind: "inviteEnded", inviteId: state.inviteId });
        this.logPairing(state.inviteId, null, "cancelled");
        return { kind: "inviteCancelled", inviteId: state.inviteId };
      }
      case "device.pairing.reject": {
        const state = this.byRequest(r.payload.requestId) ?? refuse("notFound");
        const pending = state.applications.find((a) => a.requestId === r.payload.requestId);
        if (
          !pending ||
          this.write(state, { kind: "reject", requestId: r.payload.requestId }, this.now()).kind !==
            "ok"
        )
          refuse("invalidState");
        effects.push({
          kind: "applicationRejected",
          requestId: r.payload.requestId,
          deviceId: pending.deviceId,
        });
        this.logPairing(state.inviteId, r.payload.requestId, "rejected");
        return { kind: "applicationRejected", requestId: r.payload.requestId };
      }
      case "device.pairing.listPending": {
        const applications: PendingApplication[] = [];
        const invites = [];
        for (const row of this.db
          .query<{ id: PairingInviteId }, []>("SELECT id FROM invites ORDER BY rowid")
          .all()) {
          const s = this.invitation(row.id);
          if (!s || (s.kind !== "open" && s.kind !== "selected") || this.now() >= s.expiresAt)
            continue;
          invites.push({
            inviteId: s.inviteId,
            target: s.target,
            expiresAt: s.expiresAt,
            kind: s.kind,
          });
          for (const a of s.applications) {
            const facts = applicationFacts(this.db, a.requestId);
            const family = facts ?? { platform: "unknown" as const, browser: "unknown" as const };
            const pageOrigin = applicationPageOrigin(this.db, a.requestId);
            applications.push({
              inviteId: a.inviteId,
              requestId: a.requestId,
              deviceId: a.deviceId,
              target: a.target,
              permissions: a.permissions,
              confirmationCode: a.confirmationCode,
              label: facts?.label ?? defaultDeviceLabel(family),
              platform: family.platform,
              browser: family.browser,
              appliedAt: facts?.appliedAt ?? 0,
              expiresAt: s.expiresAt,
              state:
                s.kind === "selected" && s.selection.requestId === a.requestId
                  ? "approved"
                  : "waiting",
              ...(pageOrigin ? { pageOrigin } : {}),
            });
          }
        }
        return {
          kind: "pendingListed",
          applications: applications.slice(0, 64),
          invites: invites.slice(0, 64),
        };
      }
      case "device.invite": {
        const invite = createPairingInvite(
          this.identity.id,
          uuid(PairingInviteIdSchema),
          this.target,
          this.now(),
        );
        const available = DEFAULT_DEVICE_PERMISSIONS.filter(
          (p) => environmentWide.has(p) && this.ceiling(principal.id, this.target, p, true),
        );
        if (!available.length || !this.insertInvite(invite, available)) refuse("idConflict");
        this.logPairing(invite.inviteId, null, "invited");
        return {
          kind: "deviceInvited",
          invitation: {
            inviteId: invite.inviteId,
            target: invite.target,
            expiresAt: invite.expiresAt,
            identity: this.identity,
            origins: [...this.origins()],
          },
        };
      }
      case "device.list":
        return { kind: "devicesListed", devices: this.listDevices(principal.deviceId) };
      case "device.rename": {
        const summary = this.listDevices(principal.deviceId).find(
          (d) => d.deviceId === r.payload.deviceId,
        );
        if (!summary) refuse("notFound");
        this.db.run("UPDATE device_facts SET label=? WHERE device=?", [
          r.payload.label,
          r.payload.deviceId,
        ]);
        this.devicesRevision++;
        return { kind: "deviceRenamed", device: { ...summary, label: r.payload.label } };
      }
      case "access.listSessions":
        return {
          kind: "sessionsListed",
          sessions: this.live
            .sessions()
            .map(
              ({
                environmentSessionId: sessionId,
                connectionId,
                principal,
                signer,
                authorizedAt,
              }) => ({ sessionId, connectionId, principal, signer, authorizedAt }),
            ),
        };
      case "device.revoke": {
        const device = this.device(r.payload.deviceId);
        const keyId = r.payload.deviceKeyId ?? device?.deviceKey.id;
        if (!device || device.deviceKey.id !== keyId) refuse("notFound");
        for (const successor of this.db
          .query<{ key: DeviceKeyId }, [string]>(
            "SELECT key FROM device_keys WHERE device=? AND state='successor'",
          )
          .all(device.principal.deviceId)) {
          this.db.run("UPDATE device_keys SET state='revoked' WHERE key=?", [successor.key]);
          effects.push({ kind: "revoked", deviceId: r.payload.deviceId, keyId: successor.key });
        }
        this.devicesRevision++;
        this.db.run("DELETE FROM device_page_origins WHERE device=?", [device.principal.deviceId]);
        if (device.deviceKey.state.kind === "usable") {
          this.db.run("UPDATE devices SET key_data=? WHERE device=?", [
            JSON.stringify({
              ...device.deviceKey,
              state: { kind: "revoked", revokedAt: this.now() },
            }),
            device.principal.deviceId,
          ]);
          for (const g of this.grants(device.principal.id, true))
            this.removeGrant(g, r.commandId, principal.id);
        }
        effects.push({ kind: "revoked", deviceId: r.payload.deviceId, keyId });
        return { kind: "actionAccepted" };
      }
      case "access.revoke": {
        const g = this.grants().find((g) => g.id === r.payload.grantId) ?? refuse("notFound");
        this.removeGrant(g, r.commandId, principal.id);
        effects.push({ kind: "grantsChanged" });
        return { kind: "accessChanged", grantId: g.id };
      }
      case "access.grant": {
        const p = r.payload;
        if (!this.db.query("SELECT 1 FROM devices WHERE principal=?").get(p.principalId))
          refuse("notFound");
        const ceiling = this.require(
          principal.id,
          target,
          p.permission,
          p.inheritance === "children",
        );
        if (
          rank[ceiling] < rank[p.modeCeiling] ||
          (p.permission === "environment.upgrade" &&
            (target.kind !== "environment" || p.inheritance !== "targetOnly"))
        )
          refuse("invalidState");
        const id = uuid(AccessGrantIdSchema);
        this.grant({ ...p, id, grantedBy: issuer(principal) }, r.commandId, principal.id);
        return { kind: "accessChanged", grantId: id };
      }
      case "subscription.openThread":
        return {
          kind: "subscriptionOpened",
          subscriptionId: r.payload.subscriptionId,
          streamId: r.payload.streamId,
        };
      default:
        return refuse("unsupported");
    }
  }
  private logPairing(
    inviteId: PairingInviteId,
    requestId: PairingRequestId | null,
    change: PairingChange["change"],
  ) {
    this.pairingLog.push({ serial: ++this.pairingSerial, inviteId, requestId, change });
    if (this.pairingLog.length > 64) this.pairingLog.shift();
  }
  hostSettings() {
    return readHostSettings(this.db);
  }
  saveHostSettings(change: Partial<HostSettings>) {
    return writeHostSettings(this.db, change);
  }
  noticeMarks() {
    return { devices: this.devicesRevision, pairing: this.pairingSerial };
  }
  pairingSince(serial: number) {
    return this.pairingLog.filter((entry) => entry.serial > serial);
  }
  online(device: DeviceId) {
    const first = !this.connected.has(device);
    this.connected.set(device, (this.connected.get(device) ?? 0) + 1);
    if (first) this.devicesRevision++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.connected.get(device) ?? 1) - 1;
      if (left > 0) this.connected.set(device, left);
      else {
        this.connected.delete(device);
        this.devicesRevision++;
      }
    };
  }
  onlineDevices() {
    return this.connected.size;
  }
  seen(device: DeviceId) {
    if (this.db.query("SELECT 1 FROM device_facts WHERE device=?").get(device)) {
      if (markSeen(this.db, device, this.now())) this.devicesRevision++;
      return;
    }
    const family = this.isOwner(device)
      ? hostFamily()
      : { platform: "unknown" as const, browser: "unknown" as const };
    writeFacts(this.db, device, {
      ...family,
      label: defaultDeviceLabel(family),
      createdAt: this.now(),
      pairedThrough: null,
    });
    markSeen(this.db, device, this.now());
    this.devicesRevision++;
  }
  private listDevices(current: DeviceId): DeviceSummary[] {
    const retired = new Set(readHostSettings(this.db).retiredOrigins);
    return this.db
      .query<{ device: DeviceId; key_data: string; first_owner: number }, []>(
        "SELECT device,key_data,first_owner FROM devices ORDER BY rowid",
      )
      .all()
      .map((row) => {
        const key = v.parse(DeviceKeySchema, JSON.parse(row.key_data));
        const role = row.first_owner ? ("owner" as const) : ("paired" as const);
        const family =
          role === "owner"
            ? hostFamily()
            : { platform: "unknown" as const, browser: "unknown" as const };
        const pageOrigin = devicePageOrigin(this.db, row.device);
        const facts = readFacts(this.db, row.device) ?? {
          ...family,
          label: defaultDeviceLabel(family),
          createdAt: 0,
          seenAt: null,
          pairedThrough: null,
        };
        return {
          deviceId: row.device,
          label: facts.label,
          role,
          platform: facts.platform,
          browser: facts.browser,
          createdAt: facts.createdAt,
          lastSeenAt: facts.seenAt,
          keyId: key.id,
          keyState: key.state,
          renewalPending: !!this.db
            .query("SELECT 1 FROM device_keys WHERE device=? AND state='successor'")
            .get(row.device),
          online: this.connected.has(row.device),
          current: row.device === current,
          pairedThrough: facts.pairedThrough,
          addressRetired: facts.pairedThrough !== null && retired.has(facts.pairedThrough),
          ...(pageOrigin ? { pageOrigin } : {}),
        };
      })
      .filter((summary) => summary.keyState.kind !== "revoked");
  }
  liveInvite(id: PairingInviteId) {
    const state = this.invitation(id);
    return (
      !!state &&
      (state.kind === "open" || state.kind === "selected") &&
      this.now() < state.expiresAt
    );
  }
  inviteExpiry(id: PairingInviteId) {
    return this.invitation(id)?.expiresAt ?? 0;
  }
  pageOrigin(deviceId: DeviceId) {
    return this.usable(this.device(deviceId)) ? devicePageOrigin(this.db, deviceId) : null;
  }
  admitsPageOrigin(origin: string) {
    return this.db
      .query<{ device: DeviceId }, [string]>(
        "SELECT device FROM device_page_origins WHERE origin=? ORDER BY rowid",
      )
      .all(origin)
      .some(({ device }) => this.usable(this.device(device)));
  }
  keyFor(deviceId: DeviceId, keyId: DeviceKeyId): DeviceActor | null {
    const current = this.device(deviceId);
    if (!current) return null;
    if (current.deviceKey.id === keyId) return current;
    if (current.deviceKey.state.kind !== "usable") return null;
    const row = this.db
      .query<{ key_data: string }, [string, string]>(
        "SELECT key_data FROM device_keys WHERE key=? AND device=? AND state='successor'",
      )
      .get(keyId, deviceId);
    return row
      ? {
          principal: current.principal,
          deviceKey: v.parse(DeviceKeySchema, JSON.parse(row.key_data)),
        }
      : null;
  }
  keyUsed(deviceId: DeviceId, keyId: DeviceKeyId) {
    const retired = this.db
      .transaction(() => {
        const current = this.device(deviceId);
        if (!current || current.deviceKey.id === keyId || current.deviceKey.state.kind !== "usable")
          return null;
        const row = this.db
          .query<{ key_data: string }, [string, string]>(
            "SELECT key_data FROM device_keys WHERE key=? AND device=? AND state='successor'",
          )
          .get(keyId, deviceId);
        if (!row) return null;
        const successor = v.parse(DeviceKeySchema, JSON.parse(row.key_data));
        this.db.run("DELETE FROM device_keys WHERE key=?", [keyId]);
        this.db.run("INSERT OR REPLACE INTO device_keys VALUES(?,?,?,'retired')", [
          current.deviceKey.id,
          deviceId,
          JSON.stringify(current.deviceKey),
        ]);
        this.db.run("UPDATE devices SET key=?,key_data=? WHERE device=?", [
          successor.id,
          JSON.stringify(successor),
          deviceId,
        ]);
        this.devicesRevision++;
        return current.deviceKey.id;
      })
      .immediate();
    if (retired) this.live.notify({ kind: "revoked", deviceId, keyId: retired });
    this.seen(deviceId);
  }
  renewKey(
    actor: DeviceActor,
    commandId: CommandId,
    input: { keyId: DeviceKeyId; publicKey: string; proof: string },
  ): CommandReceipt {
    try {
      return this.db
        .transaction(() => {
          const current = this.device(actor.principal.deviceId);
          if (
            !this.usable(current, actor.deviceKey.id) ||
            current.principal.id !== actor.principal.id ||
            current.deviceKey.state.kind !== "usable"
          )
            refuse("invalidState");
          const intent = canonicalJson({ method: "device.renewKey", ...input });
          const old = this.receipt(commandId, current.principal.id, intent);
          if (old) return old;
          if (current.deviceKey.state.expiresAt - this.now() > DEVICE_LIMITS.renewWithinMs)
            refuse("invalidState");
          const text = keyRenewalProofText({
            kind: "device.renewKey",
            environmentId: this.identity.id,
            deviceId: current.principal.deviceId,
            oldKeyId: current.deviceKey.id,
            keyId: input.keyId,
            publicKey: input.publicKey,
          });
          if (
            input.publicKey === current.deviceKey.publicKey ||
            !verifyKeyProof(input.publicKey, text, input.proof)
          )
            throw new Rejected({ kind: "invalidProof" });
          if (
            this.db.query("SELECT 1 FROM devices WHERE key=?").get(input.keyId) ||
            this.db.query("SELECT 1 FROM device_keys WHERE key=?").get(input.keyId)
          )
            refuse("idConflict");
          this.db.run("DELETE FROM device_keys WHERE device=? AND state='successor'", [
            current.principal.deviceId,
          ]);
          const deviceKey: DeviceKey = {
            id: input.keyId,
            deviceId: current.principal.deviceId,
            publicKey: v.parse(DeviceKeySchema.entries.publicKey, input.publicKey),
            state: { kind: "usable", expiresAt: this.now() + PAIRING_LIMITS.deviceKeyMs },
          };
          this.db.run("INSERT INTO device_keys VALUES(?,?,?,'successor')", [
            deviceKey.id,
            deviceKey.deviceId,
            JSON.stringify(deviceKey),
          ]);
          this.devicesRevision++;
          const receipt: CommandReceipt = {
            kind: "accepted",
            commandId,
            result: { kind: "keyRenewed", deviceKey },
          };
          this.save(current.principal.id, intent, receipt);
          return receipt;
        })
        .immediate();
    } catch (e) {
      if (e instanceof Rejected) return { kind: "rejected", commandId, failure: e.failure };
      throw e;
    }
  }
  forgetSelf(
    actor: DeviceActor,
    commandId: CommandId,
    input: { deviceId: DeviceId },
  ): CommandReceipt {
    const effects: AccessNotification[] = [];
    try {
      const receipt = this.db
        .transaction(() => {
          const current = this.device(actor.principal.deviceId);
          if (
            !this.usable(current, actor.deviceKey.id) ||
            current.principal.id !== actor.principal.id
          )
            refuse("invalidState");
          if (input.deviceId !== current.principal.deviceId)
            throw new Rejected({
              kind: "missingPermission",
              permission: "access.give",
              target: this.target,
            });
          const intent = canonicalJson({ method: "device.forget", ...input });
          const old = this.receipt(commandId, current.principal.id, intent);
          if (old) return old;
          if (
            this.isOwner(current.principal.deviceId) &&
            !this.db
              .query<{ device: DeviceId }, [string]>(
                "SELECT device FROM devices WHERE first_owner=1 AND device<>?",
              )
              .all(current.principal.deviceId)
              .some(({ device }) => this.usable(this.device(device)))
          )
            refuse("invalidState");
          const result = this.execute(
            current.principal,
            this.target,
            { method: "device.revoke", commandId, payload: { deviceId: input.deviceId } },
            effects,
          );
          const accepted: CommandReceipt = { kind: "accepted", commandId, result };
          this.save(current.principal.id, intent, accepted);
          return accepted;
        })
        .immediate();
      for (const e of effects) this.live.notify(e);
      return receipt;
    } catch (e) {
      if (e instanceof Rejected) return { kind: "rejected", commandId, failure: e.failure };
      throw e;
    }
  }
  private removeGrant(g: PermissionGrant, c: CommandId, actor: PrincipalId) {
    this.db.run("DELETE FROM grants WHERE id=?", [g.id]);
    this.change(c, actor, g.target, { kind: "revoked", grantId: g.id });
  }
}
type CommandFields<T> = T extends SignedRequest
  ? Pick<T, "commandId" | "method" | "payload">
  : never;
type AccessCommand = CommandFields<SignedRequest>;
