import { dlopen, JSCallback } from "bun:ffi";
import { join } from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import { InstancePublicationSchema, readInstancePublication } from "@kraka/environment";
import * as v from "valibot";
import type { ServiceSpec } from "./native";
declare const KRAKA_SERVICE_DLL: string;

export async function dispatchWindowsService(spec: ServiceSpec) {
  const temp = await mkdtemp(join(tmpdir(), "kraka-scm-"));
  const file = join(temp, "service.dll");
  try {
    await writeFile(file, Buffer.from(KRAKA_SERVICE_DLL, "base64"), { flag: "wx" });
    const dll = dlopen(file, {
      service_begin: { args: ["function", "function", "function"], returns: "int" },
      service_finished: { args: [], returns: "int" },
      service_ready: { args: [], returns: "void" },
      service_end: { args: ["u32"], returns: "void" },
    });
    const start = Promise.withResolvers<void>(),
      stop = Promise.withResolvers<void>(),
      exit = Promise.withResolvers<void>();
    const cb = (fn: () => void) =>
      new JSCallback(fn, { args: [], returns: "void", threadsafe: true });
    const started = cb(start.resolve),
      stopped = cb(stop.resolve),
      ended = cb(exit.resolve);
    // The native dispatch thread is outside Bun's event loop.
    const keepAlive = setInterval(() => {}, 2147483647);
    try {
      if (!dll.symbols.service_begin(started.ptr, stopped.ptr, ended.ptr))
        throw Error("SCM dispatcher unavailable");
      await Promise.race([
        start.promise,
        exit.promise.then(() => {
          throw Error("SCM did not start this process");
        }),
      ]);
      try {
        const current = await readActiveRelease(spec.root);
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
          dll.symbols.service_ready();
          await Promise.race([
            stop.promise,
            child.exited.then(() => {
              throw Error("Service writer exited");
            }),
          ]);
        } finally {
          if (child.exitCode === null) {
            child.stdin.write("stop-owned\n");
            await child.stdin.end();
          }
          await child.exited;
        }
        dll.symbols.service_end(0);
      } catch (error) {
        dll.symbols.service_end(1);
        throw error;
      } finally {
        await exit.promise;
      }
    } finally {
      while (!dll.symbols.service_finished())
        await new Promise<void>((resolve) => setImmediate(resolve));
      clearInterval(keepAlive);
      started.close();
      stopped.close();
      ended.close();
      dll.close();
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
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
