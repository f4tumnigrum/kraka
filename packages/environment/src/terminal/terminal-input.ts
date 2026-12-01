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

/** The verified principal of a signed request. Its rights are read again each time they matter. */
export type TerminalActor = {
  id: PrincipalId;
  executor?: ExecutorPrincipal;
  allows: (permission: PermissionItem, target: AuthorizationTarget) => boolean;
};

/** The part of the daemon-owned PTY handle that input and resize reach. */
export interface TerminalPty {
  readonly closed: boolean;
  write(data: Uint8Array): number;
  resize(cols: number, rows: number): void;
}

/** The durable half of a generation: its session row and the command ledger. */
export interface TerminalInputJournal {
  session(address: TerminalAddress): TerminalSession | null;
  transition(address: TerminalAddress, event: TerminalEvent): TerminalSession;
  receipt(
    actor: PrincipalId,
    commandId: CommandId,
  ): { intent: string; receipt: CommandReceipt } | null;
  /** Record the command before its PTY effect. */
  reserve(actor: PrincipalId, commandId: CommandId, intent: string, receipt: CommandReceipt): void;
  /** Replace a reserved receipt with its evidenced outcome. */
  settle(actor: PrincipalId, commandId: CommandId, receipt: CommandReceipt): void;
}

export type TerminalInputEvent =
  /** The PTY confirmed a new grid. Every remaining viewer reads it from this session. */
  | { kind: "state"; session: TerminalSession }
  /** One operation resolved. The counts are cumulative native calls for this address. */
  | {
      kind: "settled";
      commandId: CommandId | null;
      address: TerminalAddress;
      writes: number;
      resizes: number;
      /** The last grid the PTY confirmed, which differs from a requested one after a failed resize. */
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
/** The same shape the command ledger compares for every other signed method. */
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

/**
 * Owns the viewers, requested grids and control lease of one running generation.
 * Every operation runs to completion in acceptance order and rechecks the generation when its turn comes.
 */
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
    /** The last grid the PTY confirmed. It starts as the open grid. */
    private grid: TerminalGrid,
    private readonly observe: (event: TerminalInputEvent) => void = () => {},
  ) {
    this.address = {
      threadId: address.threadId,
      terminalId: address.terminalId,
      generation: address.generation,
    };
  }
  /** The subscription holding the lease, for a cheap check before queueing a release. */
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
  /** The viewer must still be attached to this generation on the connection that signed the request. */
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
  /** Apply a changed target to the PTY first. Only a confirmed grid becomes visible. */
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
  /** Removing one viewer releases only its grid and its lease. */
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
  /** The holder lost its connection or its input right while its viewer stays attached. */
  release(subscriptionId: SubscriptionId) {
    return this.run(null, () => {
      if (this.lease?.control.subscriptionId === subscriptionId) this.lease = null;
    });
  }
  /** The generation ended or the daemon is stopping. Work already queued finds it ended. */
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
  /**
   * Hand raw key bytes to the PTY at most once. The ledger keeps the address and outcome, never the text.
   * A confirmed receipt proves the handoff to the PTY and nothing about what the shell did with it.
   */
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
        // Nothing is in flight here, so a reservation without evidence was interrupted.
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
        // A short or failed handoff leaves an uncertain prefix. It is never sent again.
        if (pty.write(bytes) === bytes.length) outcome = "confirmed";
      } catch {}
      const settled = receipt(outcome);
      journal.settle(actor.id, commandId, settled);
      return settled;
    });
  }
  /** A viewer proposes its own grid. The receipt carries the grid the PTY actually has. */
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
