import { utilityProcess, type UtilityProcess } from "electron";
import type { HostState } from "@kraka/interface-core";
import {
  coreUnavailable,
  parseFromCore,
  parseResult,
  type Call,
  type Results,
  type Settings,
  type ToCore,
} from "./settings-protocol";
import { log } from "./log";
import { afterExit, coreEnv, exitTimeout, readyTimeout } from "./supervision";

interface Pending {
  readonly name: Call["name"];
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

export interface CoreEvents {
  readonly state: (state: HostState) => void;
  readonly ready: (settings: Settings) => void;
}

export class Core {
  readonly #entry: string;
  readonly #desk: string;
  readonly #events: CoreEvents;
  readonly #pending = new Map<number, Pending>();
  #child: UtilityProcess | null = null;
  #state: HostState = "recovering";
  #exits: readonly number[] = [];
  #nextId = 0;
  #stopping = false;
  #readyTimer: ReturnType<typeof setTimeout> | undefined;
  #restartTimer: ReturnType<typeof setTimeout> | undefined;
  #settled: (() => void) | null = null;
  #finished: (() => void) | null = null;

  constructor(entry: string, desk: string, events: CoreEvents) {
    this.#entry = entry;
    this.#desk = desk;
    this.#events = events;
  }

  get state(): HostState {
    return this.#state;
  }

  start(): Promise<void> {
    const settled = new Promise<void>((resolve) => {
      this.#settled = resolve;
    });
    this.#fork();
    return settled;
  }

  request<N extends Call["name"]>(call: Extract<Call, { readonly name: N }>): Promise<Results[N]> {
    const child = this.#child;
    if (child === null || this.#state !== "ready") {
      return Promise.reject(new Error(coreUnavailable));
    }
    const id = this.#nextId;
    this.#nextId += 1;
    return new Promise<Results[N]>((resolve, reject) => {
      this.#pending.set(id, {
        name: call.name,
        resolve: (value) => {
          resolve(parseResult(call.name, value));
        },
        reject,
      });
      child.postMessage({ kind: "call", id, call } satisfies ToCore);
    });
  }

  stop(): Promise<void> {
    this.#stopping = true;
    clearTimeout(this.#restartTimer);
    clearTimeout(this.#readyTimer);
    const child = this.#child;
    if (child === null) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, exitTimeout);
      this.#finished = () => {
        clearTimeout(timer);
        child.kill();
        resolve();
      };
      child.postMessage({ kind: "exit" } satisfies ToCore);
    });
  }

  #fork(): void {
    const child = utilityProcess.fork(this.#entry, [], {
      serviceName: "kraka-core",
      stdio: "pipe",
      env: coreEnv(process.env),
    });
    this.#child = child;
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on("data", (chunk: Buffer) => {
        log("info", `core: ${chunk.toString().trimEnd()}`);
      });
    }
    child.on("message", (value: unknown) => {
      this.#receive(value);
    });
    child.once("exit", (code) => {
      this.#exited(child, code);
    });
    child.once("spawn", () => {
      child.postMessage({ kind: "start", desk: this.#desk } satisfies ToCore);
    });
    this.#readyTimer = setTimeout(() => {
      log("error", "the core host was not ready in time");
      child.kill();
    }, readyTimeout);
  }

  #receive(value: unknown): void {
    const message = parseFromCore(value);
    if (message === null) {
      log("warn", "a message from the core host outside the table was dropped");
      return;
    }
    switch (message.kind) {
      case "ready":
        clearTimeout(this.#readyTimer);
        this.#events.ready(message.settings);
        this.#become("ready");
        this.#settle();
        return;
      case "result":
        this.#pending.get(message.id)?.resolve(message.value);
        this.#pending.delete(message.id);
        return;
      case "failure":
        this.#pending.get(message.id)?.reject(new Error(message.reason));
        this.#pending.delete(message.id);
        return;
      case "finished":
        this.#finished?.();
        return;
    }
  }

  #exited(child: UtilityProcess, code: number): void {
    if (this.#child !== child) {
      return;
    }
    this.#child = null;
    clearTimeout(this.#readyTimer);
    for (const pending of this.#pending.values()) {
      pending.reject(new Error(coreUnavailable));
    }
    this.#pending.clear();
    if (this.#stopping) {
      this.#finished?.();
      return;
    }
    const verdict = afterExit(this.#exits, Date.now());
    this.#exits = verdict.exits;
    log(
      "error",
      `the core host exited with ${String(code)}, ${String(verdict.exits.length)} in the last minute`,
    );
    this.#settle();
    if (verdict.delay === null) {
      this.#become("failed");
      return;
    }
    this.#become("recovering");
    this.#restartTimer = setTimeout(() => {
      this.#fork();
    }, verdict.delay);
  }

  #become(state: HostState): void {
    if (state !== this.#state) {
      this.#state = state;
      this.#events.state(state);
    }
  }

  #settle(): void {
    this.#settled?.();
    this.#settled = null;
  }
}
