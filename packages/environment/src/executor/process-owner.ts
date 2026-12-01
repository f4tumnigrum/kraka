import type { AttemptId, NativeSessionId } from "@kraka/protocol";

/** The generation separates a replacement child from the one it replaced, even when the PID repeats. */
export type ChildIdentity = { pid: number; startedAt: number; generation: number };
export type ChildBinding = { sessionId: NativeSessionId; attemptId: AttemptId };
export type ForceDisposition =
  | { kind: "shared"; peers: readonly ChildBinding[] }
  | { kind: "releasing" }
  | { kind: "released"; releasedAt: number }
  | { kind: "killed"; exitedAt: number; code: number | null; signal: string | null };
/** The first answer is immediate. A pending release or exit settles later. */
export type ForceAction = {
  process: ChildIdentity;
  disposition: ForceDisposition;
  settled: Promise<ForceDisposition> | null;
};
export type ForceClaim = { process: ChildIdentity; binding: ChildBinding; dispatchId: string };
type Child = {
  readonly pid: number;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | number | null;
  readonly exited: Promise<number>;
  kill(signal?: NodeJS.Signals): void;
};

/** Owns one spawned native child and the sessions bound to it. Only the live handle may end the process. */
export class OwnedChild {
  readonly identity: ChildIdentity;
  private readonly bindings = new Set<ChildBinding>();
  private releasing = false;
  private exit: { at: number; code: number | null; signal: string | null } | null = null;
  private readonly forced = new Map<string, ForceAction>();
  private readonly exited: Promise<{ at: number; code: number | null; signal: string | null }>;
  constructor(
    private readonly child: Child,
    generation: number,
    now: () => number = Date.now,
  ) {
    this.identity = { pid: child.pid, startedAt: now(), generation };
    const observe = () => {
      this.exit ??= {
        at: now(),
        code: child.exitCode,
        signal: child.signalCode === null ? null : String(child.signalCode),
      };
      return this.exit;
    };
    this.exited = child.exited.then(observe, observe);
  }
  bind(binding: ChildBinding) {
    this.bindings.add(binding);
    return () => this.bindings.delete(binding);
  }
  /** The owner began its ordinary close. A later force call waits for that release. */
  release() {
    this.releasing = true;
  }
  /** Returns null when the claim names another child, generation or binding. */
  force(claim: ForceClaim): ForceAction | null {
    const { pid, startedAt, generation } = this.identity;
    const bound = [...this.bindings].find(
      (b) => b.sessionId === claim.binding.sessionId && b.attemptId === claim.binding.attemptId,
    );
    if (
      !bound ||
      claim.process.pid !== pid ||
      claim.process.startedAt !== startedAt ||
      claim.process.generation !== generation
    )
      return null;
    const repeated = this.forced.get(claim.dispatchId);
    if (repeated) return repeated;
    const peers = [...this.bindings].filter((b) => b !== bound).map((b) => ({ ...b }));
    let action: ForceAction;
    if (peers.length)
      action = { process: this.identity, disposition: { kind: "shared", peers }, settled: null };
    else if (this.exit)
      action = {
        process: this.identity,
        disposition: { kind: "released", releasedAt: this.exit.at },
        settled: null,
      };
    else if (this.releasing)
      action = {
        process: this.identity,
        disposition: { kind: "releasing" },
        settled: this.exited.then((exit) => ({ kind: "released", releasedAt: exit.at })),
      };
    else {
      this.child.kill("SIGKILL");
      action = {
        process: this.identity,
        disposition: { kind: "releasing" },
        settled: this.exited.then((exit) => ({
          kind: "killed",
          exitedAt: exit.at,
          code: exit.code,
          signal: exit.signal,
        })),
      };
    }
    this.forced.set(claim.dispatchId, action);
    return action;
  }
}
