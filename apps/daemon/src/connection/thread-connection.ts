import { executorPublicKey, type ExecutorToolHost } from "../executor/executor-tool-host";
import type { ExecutorToolGrant } from "@kraka/environment";
import { recheckTerminals } from "../signed-requests/terminal";
import { closePreviewRequests, recheckPreviews } from "../signed-requests/preview";
import {
  advertisedMinor,
  dispatch,
  forToolHost,
  offers,
  traitsOf,
} from "../signed-requests/registry";
import { watchSettings } from "../signed-requests/settings";
import type { WriterServices } from "../signed-requests/context";
import { createPublicKey, randomBytes, verify } from "node:crypto";
import * as v from "valibot";
import {
  CATALOG_CHANGES_MINOR,
  DEVICE_ADMIN_MINOR,
  DEVICE_LIMITS,
  canonicalJson,
  DEFAULT_DEVICE_PERMISSIONS,
  LINK_FACTS_MINOR,
  MACHINE_LABEL_MINOR,
  sendLogicalRequest,
  type PermissionItem,
  type PrivateSecretRequest,
  PAIRING_LIMITS,
  ConnectionIdSchema,
  ServerHelloSchema,
  SessionAuthorizedSchema,
  TRANSPORT_LIMITS,
  RequestUploads,
  SERVER_STREAMS_MINOR,
  type SessionAuthorized,
  type SignedRequest,
  type InboundSettingWrite,
  type ClientAuthentication,
  type ThreadId,
  type ProjectId,
  type CommandReceipt,
  type CommandId,
  type WorkspaceTargetSchema,
  workspaceAuthorizationTarget,
  type AuthorizationTarget,
} from "@kraka/protocol";
import {
  type GitStatusCache,
  LocalDiffService,
  type LocalActor,
  pairedDevicesFullAccess,
  readProject,
  readThread,
} from "@kraka/environment";
import { ThreadSubscriptions } from "./thread-subscriptions";
import { AttachmentTransfers } from "./attachment-transfers";
import { GitStatusSubscriptions } from "./git-status-subscriptions";
import type { SocketApplication } from "./flow-socket";

type WorkspaceTarget = v.InferOutput<typeof WorkspaceTargetSchema>;
const transportFeatures = [
  "strictSchemas",
  "signedRequests",
  "objectReplacementSync",
  "perStreamFlowControl",
  "binaryContentChunks",
] as const;
export type ConnectionTools = {
  toolHost: ExecutorToolHost;
  gitStatusCache: GitStatusCache;
};
export async function threadConnection(
  services: WriterServices,
  { toolHost, gitStatusCache }: ConnectionTools,
  nonce: string,
  reportPermissions = false,
  linkedOrigin: string | null = null,
): Promise<SocketApplication | null> {
  const { store, host, accepting } = services;
  if (host.identity.id !== store.writer.environmentId) return null;
  host.store.pairedDevicesFullAccess = () => pairedDevicesFullAccess(store);
  const epoch = v.parse(ConnectionIdSchema, crypto.randomUUID());
  const fields = {
    kind: "server.hello",
    connectionId: epoch,
    challengeId: crypto.randomUUID(),
    challenge: randomBytes(32).toString("base64url"),
    clientNonce: nonce,
    protocolVersion: { major: 1, minor: advertisedMinor },
    features: [...transportFeatures, ...offers.flatMap((offer) => offer.feature ?? [])],
    identity: host.identity,
  };
  const hello = v.parse(ServerHelloSchema, {
    ...fields,
    identityProof: await host.port.sign(canonicalJson(fields)),
  });
  const issued = Date.now();
  let check = () => {};
  return {
    epoch,
    beforeSend: () => check(),
    attach(peer, wake) {
      let quotaSession: AbortController | undefined;
      const quotaViews = new Map<string, () => void>();
      const allowsEnvironmentView = () =>
        !!session &&
        !!usable(session.signer) &&
        !!host.store.ceiling(
          session.principal.id,
          { kind: "environment", environmentId: host.identity.id },
          "thread.view",
        );
      const watch = watchSettings(store);
      let toolGrant: ExecutorToolGrant | null = null;
      const sessionLifetime = new AbortController();
      let seq = 0,
        session: SessionAuthorized | null = null,
        subs: ThreadSubscriptions | null = null,
        gitStatus: GitStatusSubscriptions | null = null;
      const uploads = new RequestUploads(peer);
      const attachmentTransfers = new AttachmentTransfers(store.services.attachments, peer, wake);
      const disclosures = new Map<
        CommandId,
        { stream: number | undefined; allowed: () => boolean; sensitive?: boolean }
      >();
      let boundKey: ReturnType<typeof createPublicKey> | null = null;
      let offline = () => {};
      let seenAt = 0;
      let notices: { devices: number; pairing: number; reach: number } | null = null;
      function announce() {
        if (!notices || !session || session.signer.kind !== "device") return;
        const marks = host.store.noticeMarks();
        if (marks.devices !== notices.devices) {
          notices.devices = marks.devices;
          peer.notify({ kind: "device.listChanged" });
        }
        for (const entry of host.store.pairingSince(notices.pairing))
          peer.notify(
            {
              kind: "device.pairingChanged",
              inviteId: entry.inviteId,
              requestId: entry.requestId,
              change: entry.change,
            },
            canonicalJson(["device.pairingChanged", entry.inviteId, entry.requestId]),
          );
        notices.pairing = marks.pairing;
        const reach = host.controls.revision();
        if (reach !== notices.reach) {
          notices.reach = reach;
          peer.notify({ kind: "reach.changed" });
        }
      }
      function usable(signer: ClientAuthentication["signer"]) {
        const d = host.port.registration(signer);
        return d &&
          signer.kind === "device" &&
          d.keyId === signer.keyId &&
          d.deviceKey.state.kind === "usable" &&
          d.deviceKey.state.expiresAt > Date.now() &&
          (linkedOrigin === null || host.store.pageOrigin(d.deviceId) === linkedOrigin)
          ? d
          : null;
      }
      const allowsTarget = (target: AuthorizationTarget, permission: PermissionItem) => {
        if (!session || !usable(session.signer)) return false;
        if (target.kind === "environment")
          return (
            target.environmentId === host.identity.id &&
            !!host.store.ceiling(session.principal.id, target, permission)
          );
        if (target.kind === "thread") {
          const thread = readThread(store.db, target.threadId);
          if (!thread || !host.store.ensureThread(target.threadId, thread.projectId)) return false;
        } else {
          const project = readProject(store.db, target.projectId);
          if (!project || project.environmentId !== host.identity.id) return false;
          host.store.provisionProject(target.projectId);
        }
        return !!host.store.ceiling(session.principal.id, target, permission);
      };
      const projectRows = () =>
        store.db
          .query<{ id: ProjectId; version: string }, [string]>(
            "SELECT id,json_extract(data,'$.version') AS version FROM projects WHERE environment=? ORDER BY id",
          )
          .all(host.identity.id);
      const projectsAllowed = (permission: PermissionItem) => {
        if (!session || !usable(session.signer)) return [];
        const principal = session.principal.id;
        const rows = projectRows();
        if (
          host.store.ceiling(
            principal,
            { kind: "environment", environmentId: host.identity.id },
            permission,
          )
        )
          return rows;
        const known = new Set(
          host.store.db
            .query<{ id: string }, []>("SELECT id FROM objects WHERE kind='project'")
            .all()
            .map(({ id }) => id),
        );
        return rows.filter(
          ({ id }) =>
            known.has(id) &&
            !!host.store.ceiling(principal, { kind: "project", projectId: id }, permission),
        );
      };
      const allowsSomewhere = (permission: PermissionItem) =>
        projectsAllowed(permission).length > 0 ||
        (!!session &&
          !!usable(session.signer) &&
          !!host.store.ceiling(
            session.principal.id,
            { kind: "environment", environmentId: host.identity.id },
            permission,
          ));
      const catalog = {
        executors: -1,
        listed: "",
        projects: "",
        visible: "",
      };
      const listed = (principal: SessionAuthorized["principal"]) =>
        services.executors.list(
          principal.id,
          principal.kind === "device" ? principal.ownerId : principal.id,
        );
      const executorPrint = (principal: SessionAuthorized["principal"]) =>
        allowsSomewhere("thread.view")
          ? JSON.stringify(
              listed(principal).map(({ snapshot, readiness, ...listed }) => ({
                ...listed,
                snapshot: snapshot && { ...snapshot, checkedAt: 0 },
                readiness: readiness && Object.values(readiness).map((layer) => layer.state),
              })),
            )
          : "";
      const projectPrint = () => JSON.stringify(projectRows());
      const visibleProjects = () => JSON.stringify(projectsAllowed("thread.view"));
      function observeCatalog(accessChanged: boolean) {
        if (!session || session.protocolVersion.minor < CATALOG_CHANGES_MINOR) return;
        const principal = session.principal;
        const executors = services.executors.revision();
        if (accessChanged || executors !== catalog.executors) {
          catalog.executors = executors;
          const print = executorPrint(principal);
          if (print !== catalog.listed) {
            catalog.listed = print;
            if (print) peer.notify({ kind: "executor.listChanged" });
          }
        }
        const projects = projectPrint();
        if (accessChanged || projects !== catalog.projects) {
          catalog.projects = projects;
          const visible = visibleProjects();
          if (visible !== catalog.visible) {
            catalog.visible = visible;
            peer.notify({ kind: "project.listChanged" });
          }
        }
      }
      function visibility() {
        if (!session) throw Error("Visibility requires an authorized session");
        return host.store.visibilityGeneration(session.principal.id);
      }
      const allows = (threadId: ThreadId, permission: PermissionItem) =>
        allowsTarget({ kind: "thread", threadId }, permission);
      const allowsWorkspace = (target: WorkspaceTarget) =>
        allowsTarget(workspaceAuthorizationTarget(target), "thread.view");
      const diffService = new LocalDiffService(store.services.diffCleanup);
      let refused = false;
      function accept(
        m: SignedRequest | InboundSettingWrite | PrivateSecretRequest | ClientAuthentication,
      ) {
        const device = usable(m.signer);
        const executor =
          toolHost && m.signer.kind === "executor" && linkedOrigin === null
            ? (toolGrant ?? store.services.executorTools.lookup(m.signer))
            : null;
        const actor = device ?? executor;
        if (refused) throw Error("Rejected session");
        if (
          !actor &&
          !session &&
          m.kind === "client.authenticate" &&
          m.signer.kind === "device" &&
          m.environmentId === host.identity.id &&
          m.connectionId === epoch &&
          m.challenge === hello.challenge &&
          m.challengeId === hello.challengeId &&
          Date.now() - issued <= PAIRING_LIMITS.challengeMs
        ) {
          const known = host.port.registration(m.signer);
          refused = true;
          peer.control({
            kind: "session.rejected",
            reason:
              !known ||
              known.keyId !== m.signer.keyId ||
              (linkedOrigin !== null && host.store.pageOrigin(known.deviceId) !== linkedOrigin)
                ? "unknownKey"
                : known.deviceKey.state.kind === "revoked"
                  ? "revokedKey"
                  : "keyExpired",
          });
          if (linkedOrigin === null) return;
          peer.flushControl();
          throw Error("Rejected page session");
        }
        if (
          !actor ||
          m.environmentId !== host.identity.id ||
          m.connectionId !== epoch ||
          m.challenge !== hello.challenge ||
          m.challengeId !== hello.challengeId ||
          m.protocolVersion.major !== 1 ||
          m.protocolVersion.minor > hello.protocolVersion.minor ||
          (session && m.protocolVersion.minor !== session.protocolVersion.minor) ||
          m.sequence !== seq + 1 ||
          (session && canonicalJson(m.signer) !== canonicalJson(session.signer))
        )
          throw Error("Invalid signed session");
        if (!boundKey) {
          boundKey = executorPublicKey(actor.publicKey);
        }
        const { signature, ...body } = m;
        if (
          !verify(
            "sha256",
            Buffer.from(canonicalJson(body)),
            { key: boundKey, dsaEncoding: "ieee-p1363" },
            Buffer.from(signature, "base64url"),
          )
        )
          throw Error("Invalid request signature");
        seq = m.sequence;
        if (m.kind === "client.authenticate") {
          if (
            session ||
            Date.now() - issued > PAIRING_LIMITS.challengeMs ||
            m.clientNonce !== nonce ||
            m.features.some((f) => !hello.features.includes(f)) ||
            new Set(m.features).size !== m.features.length
          )
            throw Error("Invalid negotiation");
          if (
            !m.features.includes("perStreamFlowControl") ||
            !m.features.includes("objectReplacementSync")
          )
            throw Error("Unsupported sync configuration");
          session = v.parse(SessionAuthorizedSchema, {
            kind: "session.authorized",
            environmentId: host.identity.id,
            connectionId: epoch,
            environmentSessionId: crypto.randomUUID(),
            principal: actor.principal,
            signer: m.signer,
            authorizedAt: Date.now(),
            protocolVersion: m.protocolVersion,
            features: m.features,
          });
          if (m.protocolVersion.minor >= SERVER_STREAMS_MINOR) peer.send.chooseFromTop();
          peer.control(session);
          catalog.executors = services.executors.revision();
          catalog.listed = executorPrint(session.principal);
          catalog.projects = projectPrint();
          catalog.visible = visibleProjects();
          const machineLabel =
            m.protocolVersion.minor >= MACHINE_LABEL_MINOR ? host.port.machineLabel?.() : null;
          peer.control({
            ...host.port.configuration,
            kind: "session.configuration",
            connectionId: epoch,
            environmentSessionId: session.environmentSessionId,
            transportLimits: TRANSPORT_LIMITS,
            ...(m.protocolVersion.minor >= LINK_FACTS_MINOR
              ? { daemonVersion: store.writer.version }
              : {}),
            ...(machineLabel ? { machineLabel } : {}),
          });
          if (executor) {
            if (!store.services.executorTools.isCurrent(executor))
              throw Error("Expired executor session");
            toolGrant = executor;
            return;
          }
          if (device) {
            host.store.keyUsed(device.deviceId, device.keyId);
            offline = host.store.online(device.deviceId);
            if (
              m.protocolVersion.minor >= DEVICE_ADMIN_MINOR &&
              host.store.isOwner(device.deviceId)
            )
              notices = {
                ...host.store.noticeMarks(),
                reach: host.controls.revision(),
              };
            seenAt = Date.now();
          }
          subs = new ThreadSubscriptions(
            peer,
            wake,
            store,
            {
              principal: actor.principal.id,
              visibility,
              canList: (projectId) => {
                if (!session || !usable(session.signer)) return false;
                if (
                  projectId &&
                  !host.store.db
                    .query("SELECT 1 FROM objects WHERE kind='project' AND id=?")
                    .get(projectId)
                ) {
                  if (!store.db.query("SELECT 1 FROM projects WHERE id=?").get(projectId))
                    return false;
                  host.store.provisionProject(projectId);
                }
                const target = projectId
                  ? { kind: "project" as const, projectId }
                  : { kind: "environment" as const, environmentId: host.identity.id };
                return !!host.store.ceiling(actor.principal.id, target, "thread.view");
              },
              canAnswer: (todo) => {
                if (
                  todo.state.kind !== "open" ||
                  (todo.state.route.kind === "live" && !store.services.todos.isLive(todo))
                )
                  return false;
                if (todo.body.kind === "approval") {
                  const right = store.services.todos.get(todo.id)?.binding.approval?.permission;
                  return (
                    !!right && allows(todo.threadId, right) && allows(todo.threadId, "owner.decide")
                  );
                }
                return allows(
                  todo.threadId,
                  todo.body.kind === "question" ? "thread.reply" : "owner.decide",
                );
              },
              ...(reportPermissions
                ? {
                    permissions: (id: ThreadId) =>
                      DEFAULT_DEVICE_PERMISSIONS.filter((right) => allows(id, right)),
                  }
                : {}),
              canRead: (id) => allows(id, "thread.view"),
              timelineItems: m.features.includes("timelineItems"),
              directoryDiff: m.features.includes("directoryDiff"),
              protocolMinor: m.protocolVersion.minor,
            },
            services.probe.inspectPage,
            m.features.includes("liveContent") ? services.liveContent : undefined,
          );
          gitStatus = new GitStatusSubscriptions(
            peer,
            wake,
            store,
            host.identity.id,
            allowsWorkspace,
            gitStatusCache,
            (id) => subs?.has(id) ?? false,
          );
        } else {
          const traits = traitsOf(m);
          if (
            traits.needs &&
            (!session?.features.includes(traits.needs.feature) ||
              m.protocolVersion.minor < traits.needs.minor)
          ) {
            peer.control({
              kind: "rejected",
              commandId: m.commandId,
              failure: { kind: "unsupported" },
            });
            return;
          }
          if (session && executor && toolHost && toolGrant === executor) {
            if (!forToolHost(m)) {
              peer.control({
                kind: "rejected",
                commandId: m.commandId,
                failure: { kind: "unsupported" },
              });
              return;
            }
            void toolHost
              .call(executor, m)
              .then((result) => {
                if (!session) return;
                const disclosed = traits.toolReceipt(result, {
                  store,
                  attachmentTransfers,
                  allowed: () => toolHost.canDisclose(executor, m),
                });
                if (disclosed.kind === "accepted" && !toolHost.canDisclose(executor, m)) {
                  peer.control({
                    kind: "rejected",
                    commandId: m.commandId,
                    failure: { kind: "expired" },
                  });
                } else {
                  const stream = sendLogicalRequest(peer, disclosed);
                  if (disclosed.kind === "accepted")
                    disclosures.set(m.commandId, {
                      stream,
                      allowed: () => toolHost.canDisclose(executor, m),
                    });
                }
                wake();
              })
              .catch(() => {
                if (session) {
                  peer.control({
                    kind: "programError",
                    commandId: m.commandId,
                    code: "internalError",
                  });
                  wake();
                }
              });
            return;
          }
          if (!session || !subs || !gitStatus || !device) throw Error("Configuration required");
          const principal: LocalActor = {
            id: actor.principal.id,
            environmentId: host.identity.id,
            allows: (permission, target) => allowsTarget(target, permission),
          };
          if (!accepting() && traits.whileNotAccepting === "refused") {
            sendLogicalRequest(peer, {
              kind: "rejected",
              commandId: m.commandId,
              failure: { kind: "invalidState" },
            });
            wake();
            return;
          }
          const disclose = (receipt: CommandReceipt, allowed: () => boolean) => {
            const stream = sendLogicalRequest(peer, receipt);
            disclosures.set(m.commandId, {
              stream,
              allowed,
              sensitive: receipt.kind === "accepted" && traits.recheck === "beforeEverySend",
            });
          };
          const result = dispatch(m, {
            ...services,
            scopedTo: (check) => check,
            owner: device.principal.ownerId,
            has: (feature) => !!session?.features.includes(feature),
            answer: (receipt) => peer.control(receipt),
            answerLarge: (receipt) => void sendLogicalRequest(peer, receipt),
            settle(receipt, allowed, held = allowed) {
              if (receipt.kind === "accepted" && allowed()) disclose(receipt, held);
              else
                peer.control(
                  receipt.kind === "accepted"
                    ? { kind: "rejected", commandId: m.commandId, failure: { kind: "notFound" } }
                    : receipt,
                );
            },
            attachmentTransfers,
            loginSession: {
              id: session.environmentSessionId,
              owner: device.principal.ownerId,
              signal: sessionLifetime.signal,
              active: () => session !== null && !!usable(m.signer),
            },
            principal,
            quotaViews,
            quotaSignal() {
              quotaSession ??= new AbortController();
              return quotaSession.signal;
            },
            allowsEnvironmentView,
            allowsSomewhere,
            deviceId: device.deviceId,
            session,
            subs,
            gitStatus,
            peer,
            wake,
            active: () => session !== null,
            diffService,
            visibility,
            allows,
            disclose,
            disclosures,
            failed(commandId) {
              if (session) {
                peer.control({ kind: "programError", commandId, code: "internalError" });
                wake();
              }
            },
            watch,
            projectRegistered() {},
          });
          if (result === undefined) return;
          const held =
            result?.kind === "accepted" ? traits.returned({ visibility, allowsWorkspace }) : null;
          if (result && held) {
            disclose(result, held);
            wake();
            return;
          }
          peer.control(
            result ?? {
              kind: "rejected",
              commandId: m.commandId,
              failure: { kind: "unsupported" },
            },
          );
        }
      }
      const version = host.store.db.query<{ data_version: number }, []>("PRAGMA data_version");
      let last = version.get()?.data_version,
        devicesSeen = host.store.noticeMarks().devices,
        expires = Infinity,
        full = host.store.pairedDevicesFullAccess(),
        fullCheckedAt = 0;
      check = () => {
        if (!session) return;
        recheckTerminals(peer, allows);
        recheckPreviews(peer, allows);
        if (toolGrant) {
          for (const [id, entry] of disclosures) {
            if (
              entry.stream === undefined
                ? peer.send.pending.control === 0
                : !peer.send.snapshot(entry.stream)
            )
              disclosures.delete(id);
            else if (!entry.allowed()) throw Error("Executor authority expired");
          }
          return;
        }
        announce();
        if (session.signer.kind === "device" && Date.now() - seenAt >= DEVICE_LIMITS.seenEveryMs) {
          seenAt = Date.now();
          host.store.seen(session.signer.deviceId);
        }
        let next = version.get()?.data_version;
        const devicesNow = host.store.noticeMarks().devices;
        if (devicesNow !== devicesSeen) {
          devicesSeen = devicesNow;
          next = Number.NaN;
        }
        if (Date.now() - fullCheckedAt >= 1000) {
          fullCheckedAt = Date.now();
          const now = host.store.pairedDevicesFullAccess();
          if (now !== full) {
            full = now;
            next = Number.NaN;
          }
        }
        observeCatalog(next !== last);
        for (const [id, d] of disclosures) {
          if (
            d.stream === undefined ? peer.send.pending.control === 0 : !peer.send.snapshot(d.stream)
          )
            disclosures.delete(id);
          else if ((d.sensitive || next !== last) && !d.allowed())
            throw Error("Read authority expired");
        }
        if (next === last && Date.now() < expires && expires !== Infinity) return;
        const device = usable(session.signer);
        if (!device || device.deviceKey.state.kind !== "usable") {
          peer.flushControl();
          throw Error("Device registration ended");
        }
        expires = device.deviceKey.state.expiresAt;
        if (next !== last) {
          if (
            (quotaSession || quotaViews.size) &&
            !allowsEnvironmentView() &&
            !allowsSomewhere("thread.send")
          ) {
            quotaSession?.abort();
            quotaSession = undefined;
            for (const detach of quotaViews.values()) detach();
            quotaViews.clear();
          }
          subs?.recheckAccess();
          gitStatus?.recheckAccess();
        }
        last = Number.isNaN(next) ? version.get()?.data_version : next;
      };
      const timer = setInterval(peer.contained(wake), 250);
      timer.unref();
      peer.control(hello);
      return {
        control(m) {
          if (m.kind === "client.authenticate" || m.kind === "signedRequest") accept(m);
          else if (
            m.kind === "transport.content" &&
            session &&
            (toolGrant || usable(session.signer))
          )
            uploads.declare(m);
          else if (m.kind === "transport.probe" && session && (toolGrant || usable(session.signer)))
            peer.control({ kind: "transport.echo", serial: m.serial });
          else if (m.kind === "stream.reset") {
            uploads.drop(m.streamId);
            attachmentTransfers.discarded(m.streamId);
            peer.receive.cancel(m.streamId);
          } else throw Error("Unexpected thread control");
        },
        data(frame, size) {
          if (attachmentTransfers.data(frame, size)) return;
          const req = uploads.data(frame, size, session?.features);
          if (req) accept(req);
        },
        discarded(id) {
          uploads.drop(id);
          attachmentTransfers.discarded(id);
        },
        close() {
          offline();
          quotaSession?.abort();
          for (const detach of quotaViews.values()) detach();
          quotaViews.clear();
          watch.close();
          session = null;
          sessionLifetime.abort();
          attachmentTransfers.close();
          clearInterval(timer);
          diffService.close();
          subs?.close();
          gitStatus?.close();
          closePreviewRequests(peer);
        },
      };
    },
  };
}
