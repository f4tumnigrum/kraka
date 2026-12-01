import * as v from "valibot";
import {
  canonicalJson,
  TerminalGridSchema,
  type AuthorizationTarget,
  type CommandId,
  type CommandReceipt,
  type EnvironmentSessionId,
  type ExecutorPrincipal,
  type PermissionItem,
  type PrincipalId,
  type SubscriptionId,
  type TerminalAddress,
  type TerminalControl,
  type TerminalGrid,
  type TerminalSession,
} from "@kraka/protocol";
import { acceptsTerminalInput, updateTerminalViewers, type TerminalEvent } from "./terminal";

export type TerminalActor = {
  id: PrincipalId;
  executor?: ExecutorPrincipal;
  allows: (permission: PermissionItem, target: AuthorizationTarget) => boolean;
};

export interface TerminalPty {
  readonly closed: boolean;
  write(data: Uint8Array): number;
  resize(cols: number, rows: number): void;
}

export interface TerminalInputJournal {
  session(address: TerminalAddress): TerminalSession | null;
  transition(address: TerminalAddress, event: TerminalEvent): TerminalSession;
  receipt(
    actor: PrincipalId,
    commandId: CommandId,
  ): { intent: string; receipt: CommandReceipt } | null;
  reserve(actor: PrincipalId, commandId: CommandId, intent: string, receipt: CommandReceipt): void;
  settle(actor: PrincipalId, commandId: CommandId, receipt: CommandReceipt): void;
}

export type TerminalInputEvent =
  | { kind: "state"; session: TerminalSession }
  | {
      kind: "settled";
      commandId: CommandId | null;
      address: TerminalAddress;
      writes: number;
      resizes: number;
      grid: TerminalGrid;
    };

type Viewer = { environmentSessionId: EnvironmentSessionId; subscriptionId: SubscriptionId };
type Request = Viewer & { actor: TerminalActor; commandId: CommandId; address: TerminalAddress };
type Outcome = "accepted" | "confirmed" | "unknown";

const rejected = (
  commandId: CommandId,
  kind: "invalidState" | "idConflict" | "notFound",
): CommandReceipt => ({ kind: "rejected", commandId, failure: { kind } });
const sameAddress = (a: TerminalAddress, b: TerminalAddress) =>
  a.threadId === b.threadId && a.terminalId === b.terminalId && a.generation === b.generation;
const sameGrid = (a: TerminalGrid, b: TerminalGrid) => a.cols === b.cols && a.rows === b.rows;
const digest = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const commandIntent = (
  actor: TerminalActor,
  method: string,
  target: AuthorizationTarget,
  payload: unknown,
) =>
  canonicalJson({
    method,
    target,
    payload,
    ...(actor.executor && { attemptId: actor.executor.attemptId }),
  });

export class TerminalInputWriter {
  readonly address: TerminalAddress;
  private viewers: ReadonlyMap<SubscriptionId, TerminalGrid> = new Map();
  private readonly owners = new Map<SubscriptionId, EnvironmentSessionId>();
  private lease: { control: TerminalControl; actor: TerminalActor } | null = null;
  private ended = false;
  private tail: Promise<unknown> = Promise.resolve();
  private writes = 0;
  private resizes = 0;
  constructor(
    address: TerminalAddress,
    private grid: TerminalGrid,
    private readonly observe: (event: TerminalInputEvent) => void = () => {},
  ) {
    this.address = {
      threadId: address.threadId,
      terminalId: address.terminalId,
      generation: address.generation,
    };
  }
  get holder(): SubscriptionId | null {
    return this.lease?.control.subscriptionId ?? null;
  }
  private get target(): AuthorizationTarget {
    return { kind: "thread", threadId: this.address.threadId };
  }
  private run<T>(commandId: CommandId | null, work: () => T): Promise<T> {
    const result = this.tail.then(() => {
      try {
        return work();
      } finally {
        this.observe({
          kind: "settled",
          commandId,
          address: this.address,
          writes: this.writes,
          resizes: this.resizes,
          grid: this.grid,
        });
      }
    });
    this.tail = result.catch(() => {});
    return result;
  }
  private missing(request: Request, rights: readonly PermissionItem[]): CommandReceipt | null {
    const target: AuthorizationTarget = { kind: "thread", threadId: request.address.threadId };
    const permission = rights.find((right) => !request.actor.allows(right, target));
    return permission
      ? {
          kind: "rejected",
          commandId: request.commandId,
          failure: { kind: "missingPermission", permission, target },
        }
      : null;
  }
  private attached(request: Viewer & { address: TerminalAddress }, journal: TerminalInputJournal) {
    return (
      !this.ended &&
      sameAddress(request.address, this.address) &&
      journal.session(this.address)?.kind === "running" &&
      this.viewers.has(request.subscriptionId) &&
      this.owners.get(request.subscriptionId) === request.environmentSessionId
    );
  }
  private releaseLost() {
    if (this.lease && !this.lease.actor.allows("term.input", this.target)) this.lease = null;
  }
  private apply(target: TerminalGrid, journal: TerminalInputJournal, pty: TerminalPty) {
    if (sameGrid(target, this.grid)) return;
    if (this.ended || pty.closed || journal.session(this.address)?.kind !== "running") return;
    this.resizes++;
    try {
      pty.resize(target.cols, target.rows);
    } catch {
      return;
    }
    this.grid = target;
    this.observe({
      kind: "state",
      session: journal.transition(this.address, {
        kind: "resized",
        generation: this.address.generation,
        grid: target,
      }),
    });
  }
  private propose(
    report: Parameters<typeof updateTerminalViewers>[2],
    journal: TerminalInputJournal,
    pty: TerminalPty,
  ) {
    const next = updateTerminalViewers(this.viewers, this.grid, report);
    this.viewers = next.viewers;
    this.apply(next.grid, journal, pty);
  }
  attach(
    viewer: Viewer & {
      grid: TerminalGrid;
      commandId?: CommandId | null;
      journal: TerminalInputJournal;
      pty: TerminalPty;
    },
  ) {
    return this.run(viewer.commandId ?? null, () => {
      if (this.ended) return;
      this.owners.set(viewer.subscriptionId, viewer.environmentSessionId);
      this.propose(
        { kind: "attach", viewer: viewer.subscriptionId, grid: viewer.grid },
        viewer.journal,
        viewer.pty,
      );
    });
  }
  detach(viewer: {
    subscriptionId: SubscriptionId;
    commandId?: CommandId | null;
    journal: TerminalInputJournal;
    pty: TerminalPty;
  }) {
    return this.run(viewer.commandId ?? null, () => {
      this.owners.delete(viewer.subscriptionId);
      if (this.lease?.control.subscriptionId === viewer.subscriptionId) this.lease = null;
      this.propose({ kind: "detach", viewer: viewer.subscriptionId }, viewer.journal, viewer.pty);
    });
  }
  release(subscriptionId: SubscriptionId) {
    return this.run(null, () => {
      if (this.lease?.control.subscriptionId === subscriptionId) this.lease = null;
    });
  }
  end() {
    this.ended = true;
    this.lease = null;
  }
  requestControl(request: Request & { journal: TerminalInputJournal }): Promise<CommandReceipt> {
    const { actor, commandId, address, subscriptionId, environmentSessionId, journal } = request;
    return this.run(commandId, () => {
      const denied = this.missing(request, ["thread.view", "term.input"]);
      if (denied) return denied;
      const intent = commandIntent(
        actor,
        "terminal.control",
        { kind: "thread", threadId: address.threadId },
        { ...address, subscriptionId },
      );
      const prior = journal.receipt(actor.id, commandId);
      if (prior) return prior.intent === intent ? prior.receipt : rejected(commandId, "idConflict");
      if (!this.attached(request, journal)) return rejected(commandId, "invalidState");
      this.releaseLost();
      if (
        this.lease &&
        (this.lease.control.subscriptionId !== subscriptionId ||
          this.lease.control.environmentSessionId !== environmentSessionId)
      )
        return rejected(commandId, "invalidState");
      this.lease ??= {
        actor,
        control: { ...this.address, subscriptionId, environmentSessionId, lease: commandId },
      };
      const receipt: CommandReceipt = {
        kind: "accepted",
        commandId,
        result: { kind: "terminalControl", control: this.lease.control },
      };
      journal.reserve(actor.id, commandId, intent, receipt);
      return receipt;
    });
  }
  writeKeys(
    request: Request & {
      lease: CommandId;
      bytes: Uint8Array;
      journal: TerminalInputJournal;
      pty: TerminalPty;
    },
  ): Promise<CommandReceipt> {
    const { actor, commandId, address, subscriptionId, lease, bytes, journal, pty } = request;
    const receipt = (outcome: Outcome): CommandReceipt => ({
      kind: "accepted",
      commandId,
      result: {
        kind: "terminalInput",
        receipt: {
          threadId: address.threadId,
          terminalId: address.terminalId,
          generation: address.generation,
          commandId,
          outcome,
        },
      },
    });
    return this.run(commandId, () => {
      const denied = this.missing(request, ["thread.view", "term.input"]);
      if (denied) return denied;
      const target: AuthorizationTarget = { kind: "thread", threadId: address.threadId };
      const intent = commandIntent(actor, "terminal.write", target, {
        ...address,
        subscriptionId,
        lease,
        digest: digest(bytes),
      });
      const prior = journal.receipt(actor.id, commandId);
      if (prior) {
        if (prior.intent !== intent) return rejected(commandId, "idConflict");
        const stored = prior.receipt;
        if (
          stored.kind === "accepted" &&
          stored.result.kind === "terminalInput" &&
          stored.result.receipt.outcome === "accepted"
        ) {
          const unknown = receipt("unknown");
          journal.settle(actor.id, commandId, unknown);
          return unknown;
        }
        return stored;
      }
      this.releaseLost();
      const session = journal.session(this.address);
      if (
        !bytes.length ||
        !session ||
        !this.attached(request, journal) ||
        pty.closed ||
        !acceptsTerminalInput(
          session,
          request.environmentSessionId,
          new Set<PermissionItem>(actor.allows("term.input", target) ? ["term.input"] : []),
          this.lease?.control ?? null,
          { ...address, subscriptionId, lease },
        )
      )
        return rejected(commandId, "invalidState");
      journal.reserve(actor.id, commandId, intent, receipt("accepted"));
      this.writes++;
      let outcome: Outcome = "unknown";
      try {
        if (pty.write(bytes) === bytes.length) outcome = "confirmed";
      } catch {}
      const settled = receipt(outcome);
      journal.settle(actor.id, commandId, settled);
      return settled;
    });
  }
  resize(
    request: Request & { grid: TerminalGrid; journal: TerminalInputJournal; pty: TerminalPty },
  ): Promise<CommandReceipt> {
    const { commandId, subscriptionId, grid, journal, pty } = request;
    return this.run(commandId, () => {
      const denied = this.missing(request, ["thread.view", "term.view"]);
      if (denied) return denied;
      if (!v.is(TerminalGridSchema, grid) || !this.attached(request, journal))
        return rejected(commandId, "invalidState");
      this.propose({ kind: "resize", viewer: subscriptionId, grid }, journal, pty);
      const session = journal.session(this.address);
      return session
        ? { kind: "accepted", commandId, result: { kind: "terminalSession", session } }
        : rejected(commandId, "invalidState");
    });
  }
}
