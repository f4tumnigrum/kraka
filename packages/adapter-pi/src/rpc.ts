import { spawn } from "node:child_process";
import { debuglog } from "node:util";
import type { trackWindowsProcess } from "./windows-process";

import type { AdapterFailure } from "@kraka/environment";
import { parsePiLine, PiError, type PiNativeFrame } from "./native";

export type PiProcess = { executable: string; cwd: string; env: Readonly<Record<string, string>> };
const debug = debuglog("kraka-pi");
type Reply = {
  command: string;
  resolve: (data: unknown, position: number) => void;
  reject: (err: Error) => void;
};
export class PiRpc {
  readonly child;
  /** Taken before the child exists. Nothing this child does is older. */
  readonly startedAt: number;
  readonly exited;
  private readonly reader;
  private readonly pending = new Map<string, Reply>();
  private sequence = 0;
  private position = 0;
  private closing: Promise<void> | null = null;
  failure: AdapterFailure | null = null;
  onFrame: (frame: PiNativeFrame) => void = () => {};
  onLoss: (failure: AdapterFailure, position: number) => void = () => {};
  private windowsProcess: ReturnType<typeof trackWindowsProcess> | undefined;
  constructor(
    launch: PiProcess,
    args: string[],
    readonly epoch: number,
    trackProcess?: typeof trackWindowsProcess,
  ) {
    this.startedAt = Date.now();
    this.child = spawn(launch.executable, args, {
      cwd: launch.cwd,
      env: launch.env,
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    this.exited = new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
      this.child.once("error", reject);
      this.child.once("exit", (code, signal) => {
        debug("peer=%d child exit code=%s signal=%s", this.child.pid, code, signal);
        resolve({ code, signal });
      });
    });
    void this.exited.catch(() => {});
    try {
      this.windowsProcess =
        this.child.pid !== undefined ? trackProcess?.(this.child.pid) : undefined;
    } catch (error) {
      debug("peer=%d process handle unavailable: %s", this.child.pid, error);
    }
    const release = () => {
      this.windowsProcess?.close();
      this.windowsProcess = undefined;
    };
    void this.exited.then(release, release);
    this.child.stdin.on("error", () => void this.pipeLost("Pi RPC input pipe failed"));
    this.reader = this.read();
  }
  private lose(failure: AdapterFailure) {
    if (this.failure) return;
    this.failure = failure;
    for (const waiter of this.pending.values())
      waiter.reject(new PiError("unsafeToRetry", "Pi connection lost"));
    this.pending.clear();
    if (!this.closing) this.onLoss(failure, ++this.position);
  }
  private async pipeLost(message: string) {
    if (this.failure) return;
    const child = this.child;
    debug(
      "peer=%d %s (child exitCode=%s signalCode=%s)",
      child.pid,
      message,
      child.exitCode,
      child.signalCode,
    );
    // EOF can precede both the exit callback and reaping. A zombie still answers kill(pid, 0).
    let gone = child.exitCode !== null || child.signalCode !== null;
    if (!gone && child.pid !== undefined) {
      const pid = String(child.pid);
      try {
        if (process.platform === "win32") {
          if (this.windowsProcess) gone = this.windowsProcess.exiting();
          else process.kill(child.pid, 0);
        } else {
          const probe = Bun.spawn(["/bin/ps", "-o", "stat=", "-p", pid], {
            stdout: "pipe",
            stderr: "ignore",
            stdin: "ignore",
          });
          const [output, code] = await Promise.all([
            new Response(probe.stdout).text(),
            probe.exited,
          ]);
          gone = (code === 1 && !output.trim()) || (code === 0 && output.trim().startsWith("Z"));
        }
      } catch {
        try {
          process.kill(child.pid, 0);
        } catch (error) {
          gone = error instanceof Error && "code" in error && error.code === "ESRCH";
        }
      }
    }
    gone ||= child.exitCode !== null || child.signalCode !== null;
    if (gone) {
      const status = await this.exited.catch(() => null);
      if (status) {
        this.lose({ kind: "unexpectedExit", ...status });
        return;
      }
    }
    this.lose({ kind: "transportError", message });
  }
  private async read() {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let pending = "";
    try {
      for await (const bytes of this.child.stdout) {
        try {
          pending += decoder.decode(bytes, { stream: true });
          let end = pending.indexOf("\n");
          while (end >= 0) {
            this.line(pending.slice(0, end));
            pending = pending.slice(end + 1);
            end = pending.indexOf("\n");
          }
        } catch {
          this.lose({ kind: "protocolError", message: "Invalid Pi RPC frame" });
          return;
        }
      }
    } catch (error) {
      const code = error instanceof Error && "code" in error ? String(error.code) : null;
      await this.pipeLost(
        code && /^[A-Z0-9_]+$/.test(code)
          ? `Pi RPC output pipe failed (${code})`
          : "Pi RPC output pipe failed",
      );
      return;
    }
    try {
      pending += decoder.decode();
      if (pending) throw Error("Incomplete Pi RPC frame");
    } catch {
      this.lose({ kind: "protocolError", message: "Incomplete Pi RPC frame" });
      return;
    }
    await this.pipeLost("Pi RPC output reached EOF");
  }

  private line(line: string) {
    const position = ++this.position;
    const observedAt = Date.now();
    const frame = parsePiLine(line);
    if (!frame || this.failure) return;
    if (frame.type !== "response") {
      this.onFrame({ event: frame, position, observedAt });
      return;
    }
    const reply = this.pending.get(frame.id);
    if (!reply || reply.command !== frame.command) return;
    this.pending.delete(frame.id);
    if (frame.success) reply.resolve(frame.data, position);
    else reply.reject(new PiError("operationRejected", `Pi rejected ${reply.command}`));
  }
  async write(frame: object) {
    if (this.failure || this.closing) throw new PiError("unsafeToRetry", "Pi RPC is closed");
    const line = JSON.stringify(frame) + "\n";
    try {
      await new Promise<void>((resolve, reject) =>
        this.child.stdin.write(line, (error) => (error ? reject(error) : resolve())),
      );
    } catch {
      await this.pipeLost("Pi RPC input pipe failed");
      throw new PiError("unsafeToRetry", "Pi write failed");
    }
  }
  async request(
    command: string,
    params: object = {},
    timeout = 30_000,
    accepted?: (data: unknown, position: number) => void,
  ) {
    const id = `pi-${this.epoch}-${++this.sequence}`;
    const wait = Promise.withResolvers<unknown>();
    let timedOut = false;
    this.pending.set(id, {
      command,
      resolve: (data, position) => {
        try {
          accepted?.(data, position);
          wait.resolve(data);
        } catch (error) {
          wait.reject(error);
          this.lose({ kind: "protocolError", message: "Invalid Pi command response" });
        }
      },
      reject: wait.reject,
    });
    const timer = setTimeout(() => {
      timedOut = true;
      // The command and its ID say which reply never came.
      wait.reject(new PiError("unsafeToRetry", `Pi RPC response timed out (${command} ${id})`));
    }, timeout);
    try {
      void this.write({ ...params, type: command, id }).catch(wait.reject);
      return await wait.promise;
    } finally {
      clearTimeout(timer);
      if (!timedOut || !accepted) this.pending.delete(id);
    }
  }
  /**
   * Sends a command whose reply may outlive the caller's deadline. The observer hears the one
   * matching reply whenever it arrives, or the loss of the connection. A repeated reply is dropped.
   */
  track(
    command: string,
    params: object,
    settle: (
      outcome: { kind: "ok"; data: unknown; position: number } | { kind: "rejected" | "lost" },
    ) => void,
  ) {
    const id = `pi-${this.epoch}-${++this.sequence}`;
    this.pending.set(id, {
      command,
      resolve: (data, position) => settle({ kind: "ok", data, position }),
      reject: (error) =>
        settle({
          kind:
            error instanceof PiError && error.reason === "operationRejected" ? "rejected" : "lost",
        }),
    });
    void this.write({ ...params, type: command, id }).catch(() => {
      if (this.pending.delete(id)) settle({ kind: "lost" });
    });
    return id;
  }
  close() {
    this.closing ??= this.shutdown();
    return this.closing;
  }
  private async shutdown() {
    const terminate = setTimeout(() => this.child.kill("SIGTERM"), 2_000);
    const kill = setTimeout(() => this.child.kill("SIGKILL"), 4_000);
    try {
      this.child.stdin.end();
      await Promise.allSettled([this.exited, this.reader]);
    } finally {
      clearTimeout(terminate);
      clearTimeout(kill);
    }
  }
}
