import { createPublicKey, generateKeyPairSync, randomBytes, verify } from "node:crypto";
import * as v from "valibot";
import {
  EXECUTOR_TOOL_METHODS,
  SignedRequestSchema,
  canonicalJson,
  DeliveryIdSchema,
  PrincipalIdSchema,
  type CommandId,
  type CommandReceipt,
  type PrincipalId,
  type Round,
  type ThreadId,
  type SignedRequest,
  type PermissionItem,
  ProcessIdentitySchema,
  withinPrincipalCeiling,
} from "@kraka/protocol";
import {
  commandIntent,
  invokeExecutorTool,
  readManaged,
  readReceipt,
  readThread,
  type AccessStore,
  type ExecutorSession,
  type ExecutorToolGrant,
  type EnvironmentStore,
  type LocalActor,
  type OrdinaryStops,
  type ThreadSessionBinding,
  writerStart,
  threadDirectory,
} from "@kraka/environment";
import type { ExecutorInstances, ExecutorSelection } from "./executor-instances";
import { delegatedWork } from "../work/delegated-work";
import type { DevelopmentPortDiscovery } from "../preview/port-discovery";
import { ceilingOn } from "../connection/access-ceiling";
import {
  forgeWatchCall,
  forgeWatchThread,
  isForgeWatchRequest,
  type ForgeWatchRequest,
} from "../signed-requests/forge-watch";

type Connection = {
  connectionId: string;
  challengeId: string;
  challenge: string;
  sequence: number;
};
type Installed = {
  grant: ExecutorToolGrant;
  key: ReturnType<typeof createPublicKey>;
  canSend: () => boolean;
  canRead: () => boolean;
  can: (thread: ThreadId, permission: PermissionItem) => boolean;
  invoke: (
    request: SignedRequest,
    observe?: boolean,
    previewResult?: import("@kraka/protocol").RequestResult,
  ) => CommandReceipt;
  listBranches: (
    request: Extract<SignedRequest, { method: "git.listBranches" }>,
  ) => Promise<CommandReceipt>;
  forgeWatch: (request: ForgeWatchRequest) => Promise<CommandReceipt>;
  resolveInstances: (
    request: Extract<SignedRequest, { method: "thread.launchChildren" }>,
  ) => Promise<void>;
};
export type PreviewToolExecution = {
  receipt: CommandReceipt;
  afterCommit?: () => void;
  onFailure?: () => void;
};
const toolNames = Object.keys(EXECUTOR_TOOL_METHODS).filter(
  (name): name is keyof typeof EXECUTOR_TOOL_METHODS => Object.hasOwn(EXECUTOR_TOOL_METHODS, name),
);

export class ExecutorToolHost {
  private closed = false;
  private server?: Bun.Server<Connection>;
  private readonly installed = new Map<string, Installed>();
  private readonly previewCalls = new Map<string, Promise<CommandReceipt>>();
  private readonly unregisterProcesses = new Map<string, () => void>();
  constructor(
    private readonly store: EnvironmentStore,
    private readonly access: AccessStore,
    private readonly executors: ExecutorInstances,
    private readonly stops: OrdinaryStops,
    private readonly schedule: (thread: ThreadId, command: CommandId) => void,
    private readonly prepare: (managed: NonNullable<ReturnType<typeof readManaged>>) => unknown,
    private readonly previewTool?: (
      grant: ExecutorToolGrant,
      request: SignedRequest,
      allows: (thread: ThreadId, permission: PermissionItem) => boolean,
    ) => Promise<CommandReceipt | PreviewToolExecution>,
    private readonly portDiscovery?: DevelopmentPortDiscovery,
  ) {
    // A watch outlives the turn that started it and asks again before each wake.
    store.services.forgeWatch.authority = (principal, threadId, permission) =>
      !!ceilingOn(access, store, principal, { kind: "thread", threadId }, permission);
  }

  private listen() {
    if (this.server) return this.server;
    const host = this;
    this.server = Bun.serve<Connection>({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req, server) {
        const url = new URL(req.url);
        if (
          req.method === "GET" &&
          !req.headers.has("origin") &&
          url.hostname === "127.0.0.1" &&
          url.pathname === "/tools" &&
          !url.search &&
          server.upgrade(req, {
            data: {
              connectionId: crypto.randomUUID(),
              challengeId: crypto.randomUUID(),
              challenge: randomBytes(32).toString("base64url"),
              sequence: 0,
            },
          })
        )
          return;
        return new Response(null, { status: 403 });
      },
      websocket: {
        maxPayloadLength: 1048576,
        open(ws) {
          const { sequence, ...proof } = ws.data;
          ws.send(
            JSON.stringify({
              ...proof,
              environmentId: host.store.writer.environmentId,
              instanceId: host.store.writer.instanceId,
            }),
          );
        },
        async message(ws, frame) {
          try {
            if (typeof frame !== "string") {
              ws.close(1007);
              return;
            }
            const json: unknown = JSON.parse(frame);
            if (JSON.stringify(json) !== frame) {
              ws.close(1007);
              return;
            }
            const req = v.parse(SignedRequestSchema, json);
            const installed = host.installed.get(req.signer.keyId);
            let receipt: CommandReceipt;
            if (!installed)
              receipt = {
                kind: "rejected",
                commandId: req.commandId,
                failure: { kind: "expired" },
              };
            else {
              const { signature, ...body } = req;
              const c = ws.data;
              if (
                req.protocolVersion.major !== 1 ||
                req.protocolVersion.minor !== 0 ||
                req.environmentId !== installed.grant.environmentId ||
                req.signer.kind !== "executor" ||
                req.signer.principalId !== installed.grant.principal.id ||
                req.connectionId !== c.connectionId ||
                req.challengeId !== c.challengeId ||
                req.challenge !== c.challenge ||
                !verify(
                  "sha256",
                  Buffer.from(canonicalJson(body)),
                  { key: installed.key, dsaEncoding: "ieee-p1363" },
                  Buffer.from(signature, "base64url"),
                )
              ) {
                ws.send(
                  JSON.stringify({
                    kind: "rejected",
                    commandId: req.commandId,
                    failure: { kind: "invalidProof" },
                  }),
                );
                ws.close(4001);
                return;
              }
              if (req.sequence !== c.sequence + 1)
                receipt = {
                  kind: "rejected",
                  commandId: req.commandId,
                  failure: { kind: "staleSequence" },
                };
              else {
                c.sequence = req.sequence;
                receipt = await host.call(installed.grant, req);
              }
            }
            if (
              installed &&
              receipt.kind === "accepted" &&
              !host.canDisclose(installed.grant, req)
            ) {
              ws.send(
                JSON.stringify({
                  kind: "rejected",
                  commandId: req.commandId,
                  failure: { kind: "expired" },
                }),
              );
              return;
            }
            ws.send(JSON.stringify(receipt));
          } catch {
            ws.close(1007);
          }
        },
      },
    });
    return this.server;
  }

  async install(
    session: ExecutorSession,
    binding: ThreadSessionBinding,
    round: Round,
    selection: ExecutorSelection,
  ) {
    const support = selection.snapshot.matrix.provideTools;
    if (support.kind === "unsupported" || this.closed) return;
    const thread = readThread(this.store.db, round.threadId);
    if (!thread || !this.access.ensureThread(thread.id, thread.projectId))
      throw Error("Cannot authorize tool thread");
    const delegated = this.store.db
      .query<{ owner: string }, [string]>("SELECT owner FROM child_launches WHERE child=?")
      .get(thread.id);
    const starter = this.store.db
      .query<{ actor: string }, [string]>(
        "SELECT actor FROM receipts WHERE json_extract(data,'$.result.kind')='threadStarted' AND json_extract(data,'$.result.threadId')=? ORDER BY position LIMIT 1",
      )
      .get(thread.id);
    const forker = this.store.db
      .query<{ actor: string }, [string]>(
        "SELECT actor FROM receipts WHERE json_extract(data,'$.result.kind')='threadForked' AND json_extract(data,'$.result.fork.targetThreadId')=? ORDER BY position LIMIT 1",
      )
      .get(thread.id);
    const granted = v.safeParse(
      PrincipalIdSchema,
      delegated?.owner ?? starter?.actor ?? forker?.actor,
    );
    // A thread with no recorded starter has no principal to bound its tools, so it gets none.
    if (!granted.success) return;
    const owner = granted.output;
    const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const { x, y } = keys.publicKey.export({ format: "jwk" });
    if (!x || !y) throw Error("Invalid tool public key");
    const publicKey = Buffer.concat([
      Buffer.from([4]),
      Buffer.from(x, "base64url"),
      Buffer.from(y, "base64url"),
    ]).toString("base64url");
    const grant = this.store.services.executorTools.register({
      binding,
      roundId: round.id,
      instanceVersion: selection.reg.version,
      publicKey,
      methods: toolNames,
    });
    if (!grant) throw Error("Tool binding changed");
    let unregisterProcess: (() => void) | undefined;
    const processId = session.view.processId?.();
    // An adapter that runs inside the daemon has no process of its own to attribute listeners to.
    if (processId && processId !== process.pid && this.portDiscovery) {
      const startedAt = await writerStart(processId).catch(() => null);
      if (startedAt !== null) {
        unregisterProcess = this.portDiscovery.registerExecutorProcess({
          projectId: thread.projectId,
          threadId: thread.id,
          instanceId: binding.instanceId,
          attemptId: binding.attemptId,
          process: v.parse(ProcessIdentitySchema, { pid: processId, startedAt }),
        });
      }
    }
    const handleChild = delegatedWork({
      store: this.store,
      access: this.access,
      executors: {
        defaultFor: (project) => this.executors.registry.defaultFor(project),
        choose: (instance, principal, cwd, model) =>
          this.executors.select(this.executors.current(instance, principal, cwd), model),
      },
      stops: this.stops,
      owner,
      parent: thread,
      selection,
      grant,
    });
    const installed: Installed = {
      grant,
      key: keys.publicKey,
      canSend: () =>
        !!this.access.ceiling(owner, { kind: "thread", threadId: thread.id }, "thread.send"),
      canRead: () =>
        !!this.access.ceiling(owner, { kind: "thread", threadId: thread.id }, "thread.view"),
      can: (threadId, permission) =>
        threadId === thread.id &&
        !!this.access.ceiling(owner, { kind: "thread", threadId }, permission),
      invoke: (request, observe = false, previewResult) =>
        this.access.db
          .transaction(() =>
            invokeExecutorTool({
              request,
              grant,
              transaction: this.store,
              handleChild,
              observe,
              previewResult,
              allows: (id, right) =>
                !!this.access.ceiling(owner, { kind: "thread", threadId: id }, right),
            }),
          )
          .immediate(),
      listBranches: (request) => this.listBranches(grant, owner, request),
      forgeWatch: (request) => this.forgeWatch(grant, owner, request),
      // The launch itself is one transaction and reads only instances already resolved for the
      // project directory. Another thread's checkout may have been the last one resolved.
      resolveInstances: async (request) => {
        if (!this.access.ceiling(owner, { kind: "thread", threadId: thread.id }, "thread.send"))
          return;
        const chosen = new Set(
          request.payload.items
            .filter((item) => item.projectId === thread.projectId)
            .map(
              (item) =>
                item.instanceId ??
                this.executors.registry.defaultFor(item.projectId) ??
                selection.reg.instanceId,
            ),
        );
        for (const instance of chosen)
          await this.executors.lookup(instance, owner, thread.projectId).catch(() => null);
      },
    };
    this.installed.set(grant.keyId, installed);
    const revoke = () => {
      this.installed.delete(grant.keyId);
      unregisterProcess?.();
      this.unregisterProcesses.delete(grant.keyId);
      this.store.services.executorTools.revoke(grant);
      this.store.sync.notify();
    };
    try {
      const server = this.listen();
      const configuration = {
        environmentId: grant.environmentId,
        instanceId: this.store.writer.instanceId,
        attemptId: grant.principal.attemptId,
        ...(thread.directory && {
          checkoutTarget: {
            kind: "thread",
            threadId: thread.id,
            directoryId: thread.directory.directoryId,
            generation: thread.directory.generation,
          },
        }),
        endpoint: `ws://127.0.0.1:${server.port}/tools`,
        signer: { kind: "executor", principalId: grant.principal.id, keyId: grant.keyId },
        privateKey: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      };
      const reply = await session.invoke(
        { capabilityVersion: selection.snapshot.version, support },
        {
          kind: "service",
          capability: "provideTools",
          deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
          request: {
            kind: "provideTools",
            tools: toolNames.map((name) => ({ name, configuration })),
          },
        },
      );
      if (reply.kind !== "ok" || reply.value.kind !== "service")
        throw Error("Could not install executor tools");
      if (unregisterProcess) this.unregisterProcesses.set(grant.keyId, unregisterProcess);
      return revoke;
    } catch (error) {
      revoke();
      throw error;
    }
  }

  canDisclose(grant: ExecutorToolGrant, request: SignedRequest) {
    const entry = this.installed.get(grant.keyId);
    if (!entry || !this.store.services.executorTools.isCurrent(grant)) return false;
    if (request.method === "attachment.download") return entry.canRead();
    if (request.method.startsWith("attachment.")) return entry.canSend();
    if (request.method === "thread.moveCheckout")
      return entry.can(grant.principal.threadId, "workspace.change") && entry.canRead();
    if (
      request.method.startsWith("forge.") ||
      request.method === "thread.inspectCheckout" ||
      request.method === "thread.readCheckoutMove" ||
      request.method === "git.listBranches" ||
      request.method === "thread.readChild" ||
      request.method === "todo.readAnswer"
    )
      return entry.canRead();
    return true;
  }
  async call(grant: ExecutorToolGrant, request: SignedRequest): Promise<CommandReceipt> {
    const installed = this.installed.get(grant.keyId);
    if (!installed || installed.grant !== grant)
      return { kind: "rejected", commandId: request.commandId, failure: { kind: "expired" } };
    if (request.method === "port.observe" || request.method.startsWith("preview.")) {
      const key = grant.keyId + ":" + request.commandId;
      const pending = this.previewCalls.get(key);
      if (pending) return pending;
      const execution = this.runPreviewTool(installed, request).finally(() =>
        this.previewCalls.delete(key),
      );
      this.previewCalls.set(key, execution);
      return execution;
    }
    if (request.method === "git.listBranches") return installed.listBranches(request);
    if (isForgeWatchRequest(request)) return installed.forgeWatch(request);
    if (
      request.method === "thread.launchChildren" &&
      !readReceipt(this.store.db, grant.principal.id, request.commandId)
    )
      await installed.resolveInstances(request);
    if (
      request.method === "thread.readChild" &&
      request.payload.waitMs &&
      !readReceipt(this.store.db, grant.principal.id, request.commandId)
    ) {
      const wait = Promise.withResolvers<void>();
      const check = () => {
        const result = installed.invoke(request, true);
        if (
          result.kind !== "accepted" ||
          result.result.kind !== "childStatus" ||
          !["working", "queued"].includes(result.result.child.state.kind)
        )
          wait.resolve();
      };
      const undo = this.store.sync.subscribe(check);
      const timer = setTimeout(wait.resolve, request.payload.waitMs);
      try {
        this.store.services.delegation.observer?.({
          kind: "waitRegistered",
          parentThreadId: grant.principal.threadId,
          taskId: request.payload.taskId,
          commandId: request.commandId,
        });
        check();
        await wait.promise;
      } finally {
        clearTimeout(timer);
        undo();
      }
    }
    if (this.installed.get(grant.keyId) !== installed)
      return { kind: "rejected", commandId: request.commandId, failure: { kind: "expired" } };
    const result = installed.invoke(request);
    if (result.kind === "accepted") {
      if (result.result.kind === "inputScheduled")
        this.schedule(grant.principal.threadId, request.commandId);
      if (result.result.kind === "childrenAccepted")
        for (const item of result.result.items) {
          if (item.kind !== "accepted") continue;
          const thread = readThread(this.store.db, item.threadId);
          const managed = thread?.worktreeId && readManaged(this.store.db, thread.worktreeId);
          if (
            managed &&
            (managed.claim.phase.kind === "building" || managed.claim.phase.kind === "preparing")
          )
            this.prepare(managed);
          else this.schedule(item.threadId, item.childCommandId);
        }
      // The operation is durable. Its target is prepared and committed outside this request.
      if (result.result.kind === "workspaceMove" && result.result.move.status.kind === "preparing")
        await this.store.services.workspaceMoves.driver?.accepted(result.result.move.operationId);
    }
    return result;
  }

  private async runPreviewTool(
    installed: Installed,
    request: SignedRequest,
  ): Promise<CommandReceipt> {
    if (readReceipt(this.store.db, installed.grant.principal.id, request.commandId))
      return installed.invoke(request, true);
    const authorized = installed.invoke(request, true);
    if (authorized.kind !== "accepted" || authorized.result.kind !== "actionAccepted")
      return authorized;
    if (!this.previewTool)
      return {
        kind: "rejected" as const,
        commandId: request.commandId,
        failure: { kind: "unsupported" as const },
      };
    const operation = await this.previewTool(installed.grant, request, installed.can);
    const result = "receipt" in operation ? operation.receipt : operation;
    if (result.kind !== "accepted") return result;
    if (!this.store.services.executorTools.isCurrent(installed.grant)) {
      if ("onFailure" in operation) operation.onFailure?.();
      return { kind: "rejected", commandId: request.commandId, failure: { kind: "expired" } };
    }
    const committed = installed.invoke(request, false, result.result);
    if (committed.kind === "accepted" && "afterCommit" in operation) operation.afterCommit?.();
    else if ("onFailure" in operation) operation.onFailure?.();
    return committed;
  }

  /** Links, check reads and the watch of the tool's own thread, under the thread owner's ceiling. */
  private async forgeWatch(
    grant: ExecutorToolGrant,
    owner: PrincipalId,
    request: ForgeWatchRequest,
  ): Promise<CommandReceipt> {
    const { commandId } = request;
    const refuse = (kind: "notFound" | "expired" | "unsupported"): CommandReceipt => ({
      kind: "rejected",
      commandId,
      failure: { kind },
    });
    const current = () =>
      request.environmentId === grant.environmentId &&
      request.signer.kind === "executor" &&
      request.signer.keyId === grant.keyId &&
      request.signer.principalId === grant.principal.id &&
      this.store.services.executorTools.isCurrent(grant);
    if (!current()) return refuse("expired");
    const tool = toolNames.find((name) => EXECUTOR_TOOL_METHODS[name].method === request.method);
    if (!tool || !grant.methods.has(tool)) return refuse("unsupported");
    const threadId = grant.principal.threadId;
    if (forgeWatchThread(request) !== threadId) return refuse("notFound");
    const actor: LocalActor = {
      id: grant.principal.id,
      executor: grant.principal,
      environmentId: grant.environmentId,
      allows: (permission, actual) =>
        actual.kind === "thread" &&
        actual.threadId === threadId &&
        withinPrincipalCeiling(grant.principal, actual, permission) &&
        !!this.access.ceiling(owner, actual, permission),
    };
    const receipt = await forgeWatchCall(this.store, actor, request, {
      owner,
      author: { kind: "executor", id: grant.principal.executorInstanceId },
      conflicts: false,
    });
    return receipt.kind === "accepted" && !current() ? refuse("expired") : receipt;
  }

  private async listBranches(
    grant: ExecutorToolGrant,
    owner: PrincipalId,
    request: Extract<SignedRequest, { method: "git.listBranches" }>,
  ): Promise<CommandReceipt> {
    const { commandId } = request;
    const refuse = (
      kind: "notFound" | "expired" | "unsupported" | "idConflict",
    ): CommandReceipt => ({
      kind: "rejected",
      commandId,
      failure: { kind },
    });
    if (
      request.environmentId !== grant.environmentId ||
      request.signer.kind !== "executor" ||
      request.signer.keyId !== grant.keyId ||
      request.signer.principalId !== grant.principal.id ||
      !this.store.services.executorTools.isCurrent(grant)
    )
      return refuse("expired");
    if (!grant.methods.has("listBranches")) return refuse("unsupported");
    const authTarget = { kind: "thread" as const, threadId: grant.principal.threadId };
    const allowed = () =>
      withinPrincipalCeiling(grant.principal, authTarget, "thread.view") &&
      !!this.access.ceiling(owner, authTarget, "thread.view");
    if (!allowed())
      return {
        kind: "rejected",
        commandId,
        failure: { kind: "missingPermission", target: authTarget, permission: "thread.view" },
      };
    const thread = readThread(this.store.db, grant.principal.threadId);
    if (!thread?.directory) return refuse("notFound");
    const target = {
      kind: "thread" as const,
      threadId: thread.id,
      directoryId: thread.directory.directoryId,
      generation: thread.directory.generation,
    };
    const actor: LocalActor = {
      id: grant.principal.id,
      executor: grant.principal,
      environmentId: grant.environmentId,
      allows: (permission, actual) =>
        actual.kind === "thread" &&
        actual.threadId === thread.id &&
        permission === "thread.view" &&
        allowed(),
    };
    const intent = commandIntent(actor, request.method, authTarget, { target });
    const previous = readReceipt(this.store.db, grant.principal.id, commandId);
    if (!threadDirectory(this.store, thread)) return refuse("notFound");
    if (previous) return previous.intent === intent ? previous.receipt : refuse("idConflict");
    const result = await this.store.services.branches.listBranches({
      actor,
      target,
      commandId,
    });
    return this.store.db
      .transaction(() => {
        if (
          !this.store.services.executorTools.isCurrent(grant) ||
          !allowed() ||
          !threadDirectory(this.store, thread)
        )
          return refuse("expired");
        const winner = readReceipt(this.store.db, grant.principal.id, commandId);
        if (winner) return winner.intent === intent ? winner.receipt : refuse("idConflict");
        this.store.db.run("INSERT INTO receipts(actor,command,intent,data) VALUES(?,?,?,?)", [
          grant.principal.id,
          commandId,
          intent,
          JSON.stringify(result),
        ]);
        return result;
      })
      .immediate();
  }

  close() {
    this.closed = true;
    for (const { grant } of this.installed.values())
      this.store.services.executorTools.revoke(grant);
    for (const unregister of this.unregisterProcesses.values()) unregister();
    this.unregisterProcesses.clear();
    this.installed.clear();
    this.store.sync.notify();
    this.server?.stop(true);
  }
}
export function executorPublicKey(point: string) {
  const raw = Buffer.from(point, "base64url");
  return createPublicKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: raw.subarray(1, 33).toString("base64url"),
      y: raw.subarray(33).toString("base64url"),
    },
  });
}
