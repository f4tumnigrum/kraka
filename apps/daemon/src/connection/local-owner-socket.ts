import { randomBytes, verify, type KeyObject } from "node:crypto";
import {
  inputMethods,
  readRound,
  type EnvironmentStore,
  type LocalActor,
} from "@kraka/environment";
import {
  canonicalJson,
  InboundSettingWriteSchema,
  PermissionItemSchema,
  PrincipalIdSchema,
  REQUEST_METHODS,
  RequestSignerSchema,
  SETTING_GENERATION_MINOR,
  ThreadIdSchema,
  type CommandReceipt,
  type RoundId,
  type SignedRequest,
} from "@kraka/protocol";
import * as v from "valibot";
import type { ExecutorInstances } from "../executor/executor-instances";
import type { SourceContext, WriterServices } from "../signed-requests/context";
import { dispatchShared } from "../signed-requests/registry";
import { writerProbe, type WriterProbe } from "../work/writer-probe";
import { localOwnerReadMethods, type localOwnerReads } from "./local-owner-reads";

export const localOwnerSchema = v.strictObject({
  principalId: PrincipalIdSchema,
  signer: RequestSignerSchema.options[0],
  publicKey: v.string(),
  permissions: v.array(PermissionItemSchema),
});
export type LocalOwner = v.InferOutput<typeof localOwnerSchema>;

const reads = new Set<string>(localOwnerReadMethods.map((definition) => definition.method));
const settings = new Set<string>([
  REQUEST_METHODS.readSetting.method,
  REQUEST_METHODS.writeSetting.method,
]);
const inputs = new Set<string>(inputMethods.map((definition) => definition.method));

const requests = v.variant("method", [
  REQUEST_METHODS.stopRound.schema,
  REQUEST_METHODS.readStop.schema,
  REQUEST_METHODS.forceStopRound.schema,
  REQUEST_METHODS.readForceStop.schema,
  REQUEST_METHODS.configureExecutor.schema,
  REQUEST_METHODS.refreshExecutor.schema,
  REQUEST_METHODS.registerProject.schema,
  REQUEST_METHODS.readSetting.schema,
  InboundSettingWriteSchema,
  REQUEST_METHODS.startThread.schema,
  REQUEST_METHODS.renameThread.schema,
  REQUEST_METHODS.prepareWorktree.schema,
  REQUEST_METHODS.prepareWorktreeFromCheckout.schema,
  REQUEST_METHODS.retryWorktreeSetup.schema,
  ...localOwnerReadMethods.map((m) => m.schema),
  ...inputMethods.map((m) => m.schema),
]);
type LocalRequest = v.InferOutput<typeof requests>;

const minorLimit = (method: string) => (settings.has(method) ? SETTING_GENERATION_MINOR : 1);

export type CommandSession = {
  connectionId: string;
  challengeId: string;
  challenge: string;
  sequence: number;
};
type Socket = {
  readonly readyState: number;
  send(message: string): number;
  close(code?: number): void;
};
const namesThread = v.object({ threadId: ThreadIdSchema });
const insertsIntoCurrent = v.object({ mode: v.literal("insertCurrent") });

export function localOwnerSocket(input: {
  store: EnvironmentStore;
  owner: LocalOwner;
  key: KeyObject;
  instanceId: string;
  services: WriterServices;
  startThread: WriterServices["startThread"];
  executors: ExecutorInstances;
  recipients: Map<RoundId, Pick<Socket, "readyState" | "send">>;
  reads: ReturnType<typeof localOwnerReads>;
  probe: WriterProbe;
  accepting(): boolean;
}) {
  const { store, owner, key, services, executors, recipients } = input;
  const granted = new Set(owner.permissions);
  const actor: LocalActor = {
    id: owner.principalId,
    environmentId: store.writer.environmentId,
    allows: (permission) => granted.has(permission),
  };
  const quiet = writerProbe();

  function context(answered: ReturnType<typeof Promise.withResolvers<CommandReceipt>>) {
    const answer = (receipt: CommandReceipt) => answered.resolve(receipt);
    return {
      ...services,
      startThread: input.startThread,
      probe: quiet,
      principal: actor,
      allows: (threadId, permission) => actor.allows(permission, { kind: "thread", threadId }),
      scopedTo: () => actor.allows,
      owner: actor.id,
      has: () => true,
      active: () => true,
      wake() {},
      failed: () => answered.reject(Error("The command ended in a program error")),
      answer,
      answerLarge: answer,
      disclose: answer,
      settle: answer,
      watch: { update() {} },
      projectRegistered() {},
    } satisfies SourceContext;
  }

  function afterAccepted(request: LocalRequest, receipt: CommandReceipt, socket: Socket) {
    if (receipt.kind !== "accepted") return;
    const result = receipt.result;
    const steer = request.method === REQUEST_METHODS.steerInput.method;
    const named = v.safeParse(namesThread, request.payload);
    if (
      (result.kind === "threadStarted" || result.kind === "inputScheduled") &&
      !(steer && v.is(insertsIntoCurrent, request.payload))
    ) {
      const threadId =
        result.kind === "threadStarted"
          ? result.threadId
          : named.success
            ? named.output.threadId
            : null;
      if (
        threadId &&
        executors.forThread(threadId) &&
        readRound(store.db, result.roundId)?.attempt.phase.kind === "filed"
      )
        recipients.set(result.roundId, socket);
    }
    if (inputs.has(request.method) && !steer && named.success)
      services.schedule(named.output.threadId, request.commandId);
  }

  return {
    begin(): CommandSession {
      return {
        connectionId: crypto.randomUUID(),
        challengeId: crypto.randomUUID(),
        challenge: randomBytes(32).toString("base64url"),
        sequence: 0,
      };
    },
    opened(socket: Socket, { sequence: _, ...challenge }: CommandSession) {
      socket.send(
        JSON.stringify({
          ...challenge,
          instanceId: input.instanceId,
          environmentId: actor.environmentId,
        }),
      );
    },
    async message(socket: Socket, session: CommandSession, frame: string | Buffer) {
      if (!input.accepting() || typeof frame !== "string") {
        socket.close(1008);
        return;
      }
      const request = v.parse(requests, JSON.parse(frame));
      const { signature, ...body } = request;
      if (
        request.environmentId !== actor.environmentId ||
        request.protocolVersion.major !== 1 ||
        request.protocolVersion.minor > minorLimit(request.method) ||
        request.connectionId !== session.connectionId ||
        request.challengeId !== session.challengeId ||
        request.challenge !== session.challenge ||
        request.sequence !== session.sequence + 1 ||
        !Bun.deepEquals(request.signer, owner.signer) ||
        !verify(
          "sha256",
          Buffer.from(canonicalJson(body)),
          { key, dsaEncoding: "ieee-p1363" },
          Buffer.from(signature, "base64url"),
        )
      ) {
        socket.close(1008);
        return;
      }
      session.sequence = request.sequence;
      if (reads.has(request.method)) {
        input.reads.request(socket, request as Parameters<typeof input.reads.request>[1]);
        return;
      }
      const answered = Promise.withResolvers<CommandReceipt>();
      const returned = dispatchShared(request, context(answered));
      if (returned === null) throw Error("No handler for a local command");
      if (returned) answered.resolve(returned);
      const receipt = await answered.promise;
      if (settings.has(request.method)) {
        socket.send(JSON.stringify(receipt));
        return;
      }
      if (input.probe.committed(request as SignedRequest, receipt) === "disconnect")
        socket.close(1011);
      else socket.send(JSON.stringify(receipt));
      afterAccepted(request, receipt, socket);
    },
    closed(socket: Socket) {
      for (const [roundId, recipient] of recipients)
        if (recipient === socket) recipients.delete(roundId);
      input.reads.close(socket);
    },
  };
}
