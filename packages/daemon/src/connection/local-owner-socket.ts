import { randomBytes, verify, type KeyObject } from "node:crypto";
import {
  inputMethods,
  readRound,
  type EnvironmentStore,
  type LocalActor,
} from "@kraka/environment";
import {
  canonicalJson,
  EnvironmentSessionIdSchema,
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

// The local owner's command socket: the second source of requests, beside a device's thread
// connection. It carries one signed JSON request per message and answers each with one receipt.
// Its commands go through the registry of signed requests, to the handlers a device reaches.
// What this source does differently from a device is written here, each under its own name.

/** `local-owner.json`: who the local owner is, the key it signs with, and what it may do. */
export const localOwnerSchema = v.strictObject({
  principalId: PrincipalIdSchema,
  signer: RequestSignerSchema.options[0],
  publicKey: v.string(),
  permissions: v.array(PermissionItemSchema),
});
export type LocalOwner = v.InferOutput<typeof localOwnerSchema>;

/** The five reads this socket answers in its own framing. The registry does not handle them. */
const reads = new Set<string>(localOwnerReadMethods.map((definition) => definition.method));
const settings = new Set<string>([
  REQUEST_METHODS.readSetting.method,
  REQUEST_METHODS.writeSetting.method,
]);
const inputs = new Set<string>(inputMethods.map((definition) => definition.method));

/** Everything the socket parses: fourteen commands, the eight input commands and the five reads. */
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

/**
 * The highest protocol minor a request may carry: 2 for the two setting methods, whose receipts
 * are shaped by it, and 1 for everything else. A request above it closes the socket.
 */
const minorLimit = (method: string) => (settings.has(method) ? SETTING_GENERATION_MINOR : 1);

/** One command socket's challenge and the number of the last request it took. */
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
  /** Starts a thread for the local owner. No ceiling from the access store applies to its mode. */
  startThread: WriterServices["startThread"];
  executors: ExecutorInstances;
  /** The sockets that asked for a round, which get that round's updates. */
  recipients: Map<RoundId, Pick<Socket, "readyState" | "send">>;
  reads: ReturnType<typeof localOwnerReads>;
  /** The writer's probe. Only `committed` is called from here. */
  probe: WriterProbe;
  accepting(): boolean;
}) {
  const { store, owner, key, services, executors, recipients } = input;
  const granted = new Set(owner.permissions);
  /** The local owner's permissions are this list. It names no target and is not in the access store. */
  const actor: LocalActor = {
    id: owner.principalId,
    environmentId: store.writer.environmentId,
    allows: (permission) => granted.has(permission),
  };
  // The points a fixture holds on a device's connection are not on this socket's path.
  const quiet = writerProbe();

  /** What a handler sees of this source for one request. `answered` settles with its receipt. */
  function context(
    session: CommandSession,
    answered: ReturnType<typeof Promise.withResolvers<CommandReceipt>>,
  ) {
    const answer = (receipt: CommandReceipt) => answered.resolve(receipt);
    return {
      ...services,
      startThread: input.startThread,
      probe: quiet,
      principal: actor,
      allows: (threadId, permission) => actor.allows(permission, { kind: "thread", threadId }),
      scopedTo: () => actor.allows,
      owner: actor.id,
      loginSession: {
        id: v.parse(EnvironmentSessionIdSchema, session.connectionId),
        owner: actor.id,
        signal: new AbortController().signal,
        active: () => true,
      },
      // It negotiates nothing. Of the features handlers ask about, its methods reach two:
      // queueEditing and startFromCheckout.
      has: () => true,
      active: () => true,
      wake() {},
      failed: () => answered.reject(Error("The command ended in a program error")),
      answer,
      answerLarge: answer,
      disclose: answer,
      settle: answer,
      // Nothing is pushed to this socket, so no setting file is followed.
      watch: { update() {} },
      projectRegistered() {},
    } satisfies SourceContext;
  }

  /**
   * What follows an accepted receipt on this socket, after it was sent.
   *
   * The socket that started a round or queued an input for a thread with an executor instance
   * gets that round's updates. Every accepted input command but a steer asks for a dispatch,
   * including the three that edit the queue; a device connection asks only after the commands
   * that add to the queue or move its head.
   */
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
    /** The challenge a new socket is given. */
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
    /** Takes one message. A throw means the message was malformed; the caller closes with 1007. */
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
      const returned = dispatchShared(request, context(session, answered));
      // Every method this socket parses has a handler any source may call.
      if (returned === null) throw Error("No handler for a local command");
      if (returned) answered.resolve(returned);
      const receipt = await answered.promise;
      // A setting receipt goes straight out: the probe and what follows a receipt do not apply.
      if (settings.has(request.method)) {
        socket.send(JSON.stringify(receipt));
        return;
      }
      // Before the receipt leaves, a fixture may drop the reply by closing the socket instead.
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
