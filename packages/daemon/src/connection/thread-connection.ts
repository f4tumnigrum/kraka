import { executorPublicKey, type ExecutorToolHost } from "../executor/executor-tool-host";
import type { ExecutorToolGrant } from "@kraka/environment";
import { recheckTerminals } from "../signed-requests/terminal";
import { closePreviewRequests, recheckPreviews } from "../signed-requests/preview";
import { PreviewHostManager } from "../preview/preview-host";
import { DevelopmentPortDiscovery } from "../preview/port-discovery";
import { dispatch } from "../signed-requests/registry";
import { watchSettings } from "../signed-requests/settings";
import { createPublicKey, randomBytes, verify } from "node:crypto";
import * as v from "valibot";
import {
  canonicalJson,
  DEFAULT_DEVICE_PERMISSIONS,
  sendLogicalRequest,
  type PermissionItem,
  type PrivateSecretRequest,
  PAIRING_LIMITS,
  ConnectionIdSchema,
  ServerHelloSchema,
  SessionAuthorizedSchema,
  TRANSPORT_LIMITS,
  TOOL_ACTIVITY_DETAIL_MINOR,
  RequestUploads,
  SETTING_GENERATION_MINOR,
  ATTACHMENT_TRANSFERS_MINOR,
  type SubscriptionPage,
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
  readProject,
  readThread,
  type EnvironmentStore,
} from "@kraka/environment";
import { ThreadSubscriptions } from "./thread-subscriptions";
import { AttachmentTransfers } from "./attachment-transfers";
import { GitStatusSubscriptions } from "./git-status-subscriptions";
import type { openAccessHost } from "./access";
import type { SocketApplication } from "./flow-socket";

export type FixtureThreadCommand = (
  request: SignedRequest,
  store: EnvironmentStore,
) => CommandReceipt | null;
export type SettingIngress =
  | Extract<SignedRequest, { method: "settings.read" }>
  | InboundSettingWrite;
export type FixtureSettingReply = (
  req: SettingIngress,
  execute: () => CommandReceipt,
) => CommandReceipt;
type Access = Awaited<ReturnType<typeof openAccessHost>>;
type WorkspaceTarget = v.InferOutput<typeof WorkspaceTargetSchema>;
export async function threadConnection(
  store: EnvironmentStore,
  host: Access,
  nonce: string,
  schedule: (threadId: ThreadId, commandId: CommandId) => void,
  sendInput: (
    actor: LocalActor,
    command: Extract<SignedRequest, { method: "input.send" }>,
  ) => Promise<CommandReceipt>,
  gitStatusCache: GitStatusCache,
  executors: import("../executor/executor-instances").ExecutorInstances,
  startThread: import("../signed-requests/context").RequestContext["startThread"],
  toolHost: ExecutorToolHost,
  previewHosts: PreviewHostManager,
  portDiscovery: DevelopmentPortDiscovery,
  fixtureCommand?: FixtureThreadCommand,
  inspectPage?: (page: SubscriptionPage) => SubscriptionPage,
  beforeTodo?: (id: CommandId, proceed: () => void) => void,
  stopCommand?: (
    actor: LocalActor,
    command: import("@kraka/environment").StopCommand,
  ) => CommandReceipt,
  steerCommand?: (
    actor: LocalActor,
    command: Extract<SignedRequest, { method: "input.steer" }>,
  ) => CommandReceipt,
  settingReply?: FixtureSettingReply,
  reportPermissions = false,
  beforeInputReceipt?: (
    request: SignedRequest,
    receipt: CommandReceipt,
    deliver: () => void,
  ) => void,
  accountQuota?: import("../executor/account-quota").AccountQuota,
  upgradeEnvironment?: (
    actor: LocalActor,
    request: Extract<SignedRequest, { method: "environment.upgrade" }>,
  ) => Promise<CommandReceipt>,
  accepting: () => boolean = () => true,
): Promise<SocketApplication | null> {
  if (host.identity.id !== store.writer.environmentId) return null;
  const epoch = v.parse(ConnectionIdSchema, crypto.randomUUID());
  const fields = {
    kind: "server.hello",
    connectionId: epoch,
    challengeId: crypto.randomUUID(),
    challenge: randomBytes(32).toString("base64url"),
    clientNonce: nonce,
    protocolVersion: {
      major: 1,
      minor: Math.max(
        TOOL_ACTIVITY_DETAIL_MINOR,
        SETTING_GENERATION_MINOR,
        ATTACHMENT_TRANSFERS_MINOR,
      ),
    },
    features: [
      "strictSchemas",
      "signedRequests",
      "objectReplacementSync",
      "perStreamFlowControl",
      "binaryContentChunks",
      "timelineItems",
      "directoryDiff",
      "attachmentTransfers",
      "forgeConflictHistory",
      "privateSecretSubmission",
      "queueEditing",
      "scheduledTasks",
      "startFromCheckout",
    ],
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
      function usable(signer: ClientAuthentication["signer"]) {
        const d = host.port.registration(signer);
        return d &&
          signer.kind === "device" &&
          d.keyId === signer.keyId &&
          d.deviceKey.state.kind === "usable" &&
          d.deviceKey.state.expiresAt > Date.now()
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
      function visibility() {
        if (!session) throw Error("Visibility requires an authorized session");
        return host.store.visibilityGeneration(session.principal.id);
      }
      const allows = (threadId: ThreadId, permission: PermissionItem) =>
        allowsTarget({ kind: "thread", threadId }, permission);
      const allowsWorkspace = (target: WorkspaceTarget) =>
        allowsTarget(workspaceAuthorizationTarget(target), "thread.view");
      const diffService = new LocalDiffService(store.diffCleanup);
      let refused = false;
      function accept(
        m: SignedRequest | InboundSettingWrite | PrivateSecretRequest | ClientAuthentication,
      ) {
        const device = usable(m.signer);
        const executor =
          toolHost && m.signer.kind === "executor"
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
          // The client asked with this connection's live challenge. It gets the explicit reason,
          // keeps no session, and closes the connection itself.
          const known = host.port.registration(m.signer);
          refused = true;
          peer.control({
            kind: "session.rejected",
            reason:
              !known || known.keyId !== m.signer.keyId
                ? "unknownKey"
                : known.deviceKey.state.kind === "revoked"
                  ? "revokedKey"
                  : "keyExpired",
          });
          return;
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
          peer.control(session);
          peer.control({
            ...host.port.configuration,
            kind: "session.configuration",
            connectionId: epoch,
            environmentSessionId: session.environmentSessionId,
            transportLimits: TRANSPORT_LIMITS,
          });
          if (executor) {
            if (!store.services.executorTools.isCurrent(executor))
              throw Error("Expired executor session");
            toolGrant = executor;
            return;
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
                  (todo.state.route.kind === "live" && !store.todos.isLive(todo))
                )
                  return false;
                if (todo.body.kind === "approval") {
                  const right = store.todos.get(todo.id)?.binding.approval?.permission;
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
            inspectPage,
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
          const attachmentBearingRequest =
            m.method === "attachment.upload" ||
            m.method === "attachment.status" ||
            m.method === "attachment.release" ||
            m.method === "attachment.download" ||
            ((m.method === "input.send" || m.method === "thread.start") &&
              m.payload.content.attachments.length > 0) ||
            (m.method === "todo.answer" &&
              m.payload.answers.some((answer) => answer.attachments?.length));
          if (
            attachmentBearingRequest &&
            (!session?.features.includes("attachmentTransfers") ||
              m.protocolVersion.minor < ATTACHMENT_TRANSFERS_MINOR)
          ) {
            peer.control({
              kind: "rejected",
              commandId: m.commandId,
              failure: { kind: "unsupported" },
            });
            return;
          }
          if (session && executor && toolHost && toolGrant === executor) {
            if (m.method === "todo.submitSecret" || m.method === "settings.write") {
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
                let disclosed = result;
                if (
                  m.method === "attachment.upload" &&
                  result.kind === "accepted" &&
                  result.result.kind === "contentTransferOpened"
                ) {
                  const status = store.services.attachments.status(m.payload.attachmentId);
                  const streamId =
                    status?.kind === "uploading"
                      ? attachmentTransfers.openUpload({
                          attachmentId: m.payload.attachmentId,
                          transferId: m.payload.transferId,
                          allowed: () => toolHost.canDisclose(executor, m),
                          totalBytes: m.payload.byteLength,
                          offsetBytes: status.offsetBytes,
                        })
                      : null;
                  disclosed = streamId
                    ? {
                        ...result,
                        result: {
                          ...result.result,
                          streamId,
                          ...(status?.kind === "uploading"
                            ? { offsetBytes: status.offsetBytes }
                            : {}),
                        },
                      }
                    : {
                        kind: "rejected",
                        commandId: m.commandId,
                        failure: { kind: "invalidState" },
                      };
                }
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
          if (!accepting() && m.method !== "environment.upgrade") {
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
              sensitive:
                receipt.kind === "accepted" &&
                (receipt.result.kind === "instanceLogin" ||
                  receipt.result.kind === "accountQuota" ||
                  receipt.result.kind === "terminalList" ||
                  receipt.result.kind === "terminalSession"),
            });
          };
          const result = dispatch(m, {
            store,
            host,
            executors,
            attachmentTransfers,
            startThread,
            loginSession: {
              id: session.environmentSessionId,
              owner: device.principal.ownerId,
              signal: sessionLifetime.signal,
              active: () => session !== null && !!usable(m.signer),
            },
            principal,
            accountQuota,
            quotaViews,
            quotaSignal() {
              quotaSession ??= new AbortController();
              return quotaSession.signal;
            },
            allowsEnvironmentView,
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
            schedule,
            sendInput,
            stopCommand,
            steerCommand,
            settingReply,
            watch,
            fixtureCommand,
            previewHosts,
            portDiscovery,
            beforeTodo,
            beforeInputReceipt,
            ...(upgradeEnvironment ? { upgradeEnvironment } : {}),
            accepting,
          });
          if (result === undefined) return;
          if (result?.kind === "accepted") {
            if (
              result.result.kind === "earlierSettled" ||
              result.result.kind === "threadChanged" ||
              result.result.kind === "threadPage"
            ) {
              const scope = visibility();
              disclose(result, () => scope === visibility());
              wake();
              return;
            }
            if (result.result.kind === "gitStatus") {
              disclose(
                result,
                () => m.method === "git.readStatus" && allowsWorkspace(m.payload.target),
              );
              return;
            }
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
        expires = Infinity;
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
        const next = version.get()?.data_version;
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
        if (!device || device.deviceKey.state.kind !== "usable")
          throw Error("Device registration ended");
        expires = device.deviceKey.state.expiresAt;
        if (next !== last) {
          if ((quotaSession || quotaViews.size) && !allowsEnvironmentView()) {
            quotaSession?.abort();
            quotaSession = undefined;
            for (const detach of quotaViews.values()) detach();
            quotaViews.clear();
          }
          subs?.recheckAccess();
          gitStatus?.recheckAccess();
        }
        last = next;
      };
      const timer = setInterval(wake, 250);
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
