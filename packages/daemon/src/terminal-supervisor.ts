import { userInfo } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  readThread,
  recordCommand,
  writerStart,
  type FirstSendStore,
  type FirstSendContext,
} from "@kraka/environment";
import {
  REQUEST_METHODS,
  TerminalGenerationSchema,
  TerminalIdSchema,
  type TerminalAddress,
  type TerminalGrid,
  type TerminalSession,
  type TerminalOffset,
  type SignedRequest,
  type CommandReceipt,
} from "@kraka/protocol";
import { cleanupShell } from "./terminal-process";
type Running = Extract<TerminalSession, { kind: "running" }>;
type Event =
  | { kind: "opened"; session: Running; pty: Bun.Terminal }
  | { kind: "headCommitted"; address: TerminalAddress; through: TerminalOffset; bytes: Uint8Array }
  | { kind: "viewerDetached"; address: TerminalAddress }
  | { kind: "recovered"; previous: TerminalSession; current: Running }
  | { kind: "sealed"; session: TerminalSession };
type Listener = (e: Event) => void;
const writers = new WeakMap<FirstSendStore, TerminalSupervisor>();
export function terminalSupervisor(store: FirstSendStore) {
  let writer = writers.get(store);
  if (!writer) {
    writer = new TerminalSupervisor(store);
    writers.set(store, writer);
  }
  return writer;
}
export const terminalObserver: { observe?: Listener } = {};
export function addressOf(a: TerminalAddress): TerminalAddress {
  return { threadId: a.threadId, terminalId: a.terminalId, generation: a.generation };
}
export function sameTerminal(a: TerminalAddress, b: TerminalAddress) {
  return (
    a.threadId === b.threadId && a.terminalId === b.terminalId && a.generation === b.generation
  );
}
class TerminalSupervisor {
  readonly listeners = new Set<Listener>();
  private readonly shells = new Map<
    string,
    { session: Running; close: (reason: "closed" | "environmentStopped") => Promise<void> }
  >();
  private readonly launching = new Map<string, Promise<Running>>();
  private closing = false;
  constructor(private readonly store: FirstSendStore) {}
  emit(e: Event) {
    terminalObserver.observe?.(e);
    for (const listen of this.listeners) listen(e);
  }
  get log() {
    return this.store.services.terminals;
  }
  directory(a: Pick<TerminalAddress, "threadId">) {
    const thread = readThread(this.store.db, a.threadId);
    return thread && this.store.directory(thread);
  }
  async open(
    ctx: FirstSendContext,
    payload: Extract<SignedRequest, { method: "terminal.open" }>["payload"],
  ): Promise<CommandReceipt> {
    let created = false;
    const receipt = recordCommand(
      ctx,
      REQUEST_METHODS.openTerminal,
      payload,
      { kind: "thread", threadId: payload.threadId },
      () => {
        if (this.closing || !this.directory(payload))
          return { kind: "rejected", commandId: ctx.commandId, failure: { kind: "invalidState" } };
        const a = {
          threadId: payload.threadId,
          terminalId: v.parse(TerminalIdSchema, crypto.randomUUID()),
          generation: v.parse(TerminalGenerationSchema, "1"),
        };
        created = true;
        return { kind: "terminalSession", session: this.log.create(a, payload.grid) };
      },
      ["thread.view"],
    );
    if (receipt.kind !== "accepted" || receipt.result.kind !== "terminalSession") return receipt;
    const s = receipt.result.session;
    const session = created
      ? await this.launch(s, payload.grid)
      : await (this.launching.get(s.terminalId) ?? this.log.get(s));
    return session ? { ...receipt, result: { kind: "terminalSession", session } } : receipt;
  }
  private launch(s: TerminalSession, grid: TerminalGrid) {
    const pending = this.start(s, grid).finally(() => this.launching.delete(s.terminalId));
    this.launching.set(s.terminalId, pending);
    return pending;
  }
  private async start(s: TerminalSession, grid: TerminalGrid) {
    const cwd = this.directory(s);
    if (this.closing || !cwd || s.kind !== "starting")
      throw Error("Terminal directory unavailable");
    const win = process.platform === "win32";
    const windows = win ? await import("./terminal-windows") : null;
    const shell = win
      ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe")
      : userInfo().shell;
    if (!shell) throw Error("No account shell");
    const a = addressOf(s);
    let head = s.head;
    let startup: Buffer[] | null = [];
    const eof = Promise.withResolvers<void>();
    let reason: "shellExit" | "closed" | "environmentStopped" = "shellExit";
    function output(bytes: Uint8Array) {
      if (!bytes.length) return;
      if (startup) startup.push(Buffer.from(bytes));
      else commit(bytes);
    }
    const commit = (bytes: Uint8Array) => {
      head = this.log.append(a, head, bytes);
      this.emit({ kind: "headCommitted", address: a, through: head, bytes });
    };
    if (!this.log.claimLaunch(s)) throw Error("Terminal launch already claimed");
    const proc = Bun.spawn(win ? [shell, "/D", "/Q"] : [shell], {
      cwd,
      terminal: { ...grid, data: (_, b) => output(b), exit: () => eof.resolve() },
    });
    const pty = proc.terminal;
    if (!pty) {
      proc.kill();
      await proc.exited;
      throw Error("Terminal unavailable");
    }
    let job: ReturnType<NonNullable<typeof windows>["ownShell"]> | undefined;
    try {
      job = windows?.ownShell(proc.pid);
      const identity = { pid: proc.pid, startedAt: await writerStart(proc.pid) };
      this.log.identify(a, identity);
      const running = this.log.transition(a, {
        kind: "started",
        generation: a.generation,
        process: identity,
      });
      if (running.kind !== "running") throw Error("Terminal failed to start");
      const early = startup;
      startup = null;
      for (const b of early) commit(b);
      const finished = Promise.all([proc.exited, eof.promise]).then(async ([code]) => {
        pty.close();
        await job?.close();
        const session = this.log.transition(a, {
          kind: "exit",
          generation: a.generation,
          code: proc.signalCode ? null : code,
          signal: proc.signalCode === null ? null : String(proc.signalCode),
          reason,
        });
        this.shells.delete(a.terminalId);
        this.emit({ kind: "sealed", session });
      });
      void finished.catch(() => {});
      this.shells.set(a.terminalId, {
        session: running,
        close: async (why) => {
          if (reason !== "closed") reason = why;
          if (
            !(await cleanupShell(identity, (force) => {
              if (!force) proc.kill("SIGTERM");
              // Ending only the shell leaves a command it was running attached to the
              // pseudoconsole, and the end of output never arrives. End the rest of its job too.
              job?.force();
            }))
          )
            throw Error("Terminal process exit unconfirmed");
          await finished;
        },
      });
      this.emit({ kind: "opened", session: running, pty });
      return running;
    } catch (e) {
      proc.kill();
      await proc.exited;
      pty.close();
      await job?.close();
      throw e;
    }
  }
  registerRecovery() {
    for (const { session, grid, launch, userClosed } of this.log.current()) {
      if (session.kind === "exited" && session.reason !== "environmentStopped") continue;
      this.store.recovery.register("terminal/" + session.terminalId, async () => {
        if (this.closing) return;
        let old: TerminalSession = session;
        if (session.kind === "starting" || session.kind === "running") {
          if (session.kind === "starting" && launch === "spawning")
            throw Error("Terminal launch identity unconfirmed");
          if (session.kind === "starting" && typeof launch === "object")
            this.log.transition(session, {
              kind: "started",
              generation: session.generation,
              process: launch,
            });
          const process =
            session.kind === "running"
              ? session.process
              : typeof launch === "object"
                ? launch
                : null;
          if (process && !(await cleanupShell(process)))
            throw Error("Terminal cleanup unconfirmed");
          if (userClosed) {
            this.log.transition(session, {
              kind: "exit",
              generation: session.generation,
              reason: "closed",
              code: null,
              signal: null,
            });
            return;
          }
          const sealed = this.log.transition(session, {
            kind: "processGone",
            generation: session.generation,
          });
          if (sealed.kind !== "lost") throw Error("Failed to seal terminal");
          old = sealed;
        }
        if (!this.directory(old)) return;
        const next = this.log.replaceGeneration(old, grid);
        if (next) {
          const current = await this.launch(next, grid);
          this.emit({ kind: "recovered", previous: old, current });
        }
      });
    }
  }
  async close(ctx: FirstSendContext, a: TerminalAddress): Promise<CommandReceipt> {
    const live = this.shells.get(a.terminalId);
    const receipt = recordCommand(
      ctx,
      REQUEST_METHODS.closeTerminal,
      a,
      { kind: "thread", threadId: a.threadId },
      () => {
        if (!live || !sameTerminal(live.session, a))
          return { kind: "rejected", commandId: ctx.commandId, failure: { kind: "invalidState" } };
        this.log.userClose(a);
        return { kind: "actionAccepted" };
      },
      ["thread.view"],
    );
    if (receipt.kind === "accepted" && live && sameTerminal(live.session, a))
      await live.close("closed");
    if (receipt.kind === "accepted" && this.log.get(a)?.kind !== "exited")
      throw Error("Terminal close unconfirmed");
    return receipt;
  }
  async shutdown() {
    this.closing = true;
    await Promise.allSettled(this.launching.values());
    await Promise.all([...this.shells.values()].map((s) => s.close("environmentStopped")));
  }
}
