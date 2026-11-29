import { dlopen, JSCallback, ptr } from "bun:ffi";
import { Worker } from "node:worker_threads";
import { channel } from "node:diagnostics_channel";
import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import { InstancePublicationSchema, readInstancePublication } from "@kraka/environment";
import * as v from "valibot";
import type { ServiceSpec } from "./native";
import dispatcherSource from "./windows-dispatch-worker.txt" with { type: "text" };

const serviceName = Buffer.from("Kraka\0", "utf16le");
const acceptedControls = { stop: 0x01, shutdown: 0x04 } as const;
const status = { stopped: 1, starting: 2, stopping: 3, running: 4 } as const;
const trace = channel("kraka.service-manager");

export function serviceControlHandler(
  handle: (code: 1 | 4 | 5) => void,
  failed: (e: unknown) => void,
) {
  return new JSCallback(
    (code: number) => {
      trace.publish({ kind: "control", code });
      try {
        if (code === 1 || code === 4 || code === 5) handle(code);
      } catch (e) {
        failed(e);
      }
      // Bun 1.4.5 cannot convey a threadsafe callback's return to native code.
      // HandlerEx always returns 0. Restore ERROR_CALL_NOT_IMPLEMENTED for
      // unsupported controls when Bun supports native return values.
      return 0;
    },
    { args: ["u32", "u32", "ptr", "ptr"], returns: "u32", threadsafe: true },
  );
}

export async function dispatchWindowsService(
  spec: ServiceSpec,
  createHandler = serviceControlHandler,
) {
  const { symbols: scm } = dlopen("advapi32.dll", {
    RegisterServiceCtrlHandlerExW: { args: ["ptr", "function", "ptr"], returns: "u64" },
    SetServiceStatus: { args: ["u64", "ptr"], returns: "i32" },
  });
  const { symbols: kernel } = dlopen("kernel32.dll", {
    GetLastError: { args: [], returns: "u32" },
  });
  const started = Promise.withResolvers<void>(),
    stopping = Promise.withResolvers<void>();
  let handle = 0n,
    state: number = status.starting;
  function report(next: number, error = 0) {
    const pending = next === status.starting || next === status.stopping;
    const fields = new Uint32Array([
      0x10,
      next,
      next === status.running ? acceptedControls.stop | acceptedControls.shutdown : 0,
      error,
      0,
      pending ? 1 : 0,
      pending ? 30000 : 0,
    ]);
    if (!scm.SetServiceStatus(handle, ptr(fields)))
      throw Error(`SetServiceStatus(${next}) failed (${kernel.GetLastError()})`);
    state = next;
    trace.publish({ kind: "status", state, error });
  }
  const handler = createHandler((code) => {
    if (code === 4) report(state);
    else if (state === status.running) {
      report(status.stopping);
      stopping.resolve();
    }
  }, stopping.reject);
  const main = new JSCallback(
    () => {
      trace.publish({ kind: "serviceMain" });
      try {
        handle = scm.RegisterServiceCtrlHandlerExW(ptr(serviceName), handler.ptr, null);
        if (!handle) throw Error(`RegisterServiceCtrlHandlerExW failed (${kernel.GetLastError()})`);
        report(status.starting);
        started.resolve();
      } catch (e) {
        started.reject(e);
      }
    },
    { args: ["u32", "ptr"], returns: "void", threadsafe: true },
  );
  // The dispatch call blocks until SCM releases the process. Keep the callback
  // owners on the event loop and both entries of SERVICE_TABLE_ENTRYW alive.
  const table = new BigUint64Array(new SharedArrayBuffer(32));
  if (!main.ptr) throw Error("ServiceMain callback unavailable");
  table.set([BigInt(ptr(serviceName)), BigInt(main.ptr)]);
  trace.publish({ kind: "dispatchRequested", bun: Bun.version });
  const worker = new Worker(dispatcherSource, { eval: true, workerData: table.buffer });
  const exited = new Promise<void>((resolve, reject) => {
    worker.on("message", (error: number) => {
      trace.publish({ kind: "dispatcherReturned", error });
      if (error) reject(Error(`StartServiceCtrlDispatcherW failed (${error})`));
    });
    worker.once("error", reject);
    worker.once("exit", (code) =>
      code === 0 ? resolve() : reject(Error(`Dispatcher worker exited (${code})`)),
    );
  });
  const earlyExit = exited.then(() => {
    throw Error("SCM dispatcher exited before the writer stopped");
  });
  try {
    await Promise.race([started.promise, earlyExit]);
    let stopRequested = false;
    const stop = Promise.race([stopping.promise, earlyExit]).finally(() => {
      stopRequested = true;
    });
    stop.catch(() => {});
    // This process is the stable launcher. A writer that ends after the active release changed
    // has handed over to that release, so the selected one starts in its place. A writer that
    // ends under an unchanged selection stops the service.
    for (;;) {
      const current = await readActiveRelease(spec.root);
      try {
        await runWriter(spec, current, () => stopRequested || report(status.running), stop);
        break;
      } catch (error) {
        if (stopRequested || (await readActiveRelease(spec.root)).version === current.version)
          throw error;
        trace.publish({ kind: "handover", from: current.version });
      }
    }
    report(status.stopped);
  } catch (error) {
    trace.publish({ kind: "failed", error: String(error) });
    if (handle && state !== status.stopped) report(status.stopped, 1);
    throw error;
  } finally {
    try {
      await exited;
    } finally {
      main.close();
      handler.close();
    }
  }
}

async function runWriter(
  spec: ServiceSpec,
  current: Awaited<ReturnType<typeof readActiveRelease>>,
  ready: () => void,
  stop: Promise<void>,
) {
  const child = Bun.spawn(
    [current.executable, "service", "worker", "--state-dir", spec.stateDirectory],
    { stdin: "pipe", stdout: "pipe", stderr: "ignore" },
  );
  try {
    const published = await readReady(child.stdout);
    const observed = await readInstancePublication(spec.stateDirectory);
    if (
      !observed ||
      observed.pid !== child.pid ||
      observed.version !== current.version ||
      !Bun.deepEquals(observed, published)
    )
      throw Error("Service writer unavailable");
    ready();
    await Promise.race([
      stop,
      child.exited.then(() => {
        throw Error("Service writer exited");
      }),
    ]);
  } finally {
    if (child.exitCode === null) {
      // The writer may already be gone and its input pipe broken. The request to stop must not
      // hold up the wait for its exit.
      try {
        child.stdin.write("stop-owned\n");
        void Promise.resolve(child.stdin.end()).catch(() => {});
      } catch {}
    }
    const exitCode = await child.exited;
    trace.publish({ kind: "writerExited", pid: child.pid, exitCode });
  }
}

async function readReady(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader(),
    decoder = new TextDecoder();
  let buffer = "";
  try {
    while (buffer.length < 16384) {
      const part = await reader.read();
      if (part.done) break;
      buffer += decoder.decode(part.value, { stream: true });
      const end = buffer.indexOf("\n");
      if (end !== -1)
        return v.parse(
          v.object({ kind: v.literal("ready"), publication: InstancePublicationSchema }),
          JSON.parse(buffer.slice(0, end)),
        ).publication;
    }
    throw Error("Service process did not publish readiness");
  } finally {
    reader.releaseLock();
  }
}
