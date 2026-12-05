import * as v from "valibot";
import type {
  AdapterCallResult,
  AdapterCommand,
  AdapterInstance,
  AdapterSession,
  CapabilityDeclaration,
  InstanceServiceCommand,
  InstanceServiceResult,
  InvocationResult,
  ProviderAdapter,
} from "@kraka/environment";
import { ExecutorInstanceIdSchema, type AdapterFamily } from "@kraka/protocol";
import { createReplayAdapter } from "../src/index";

export async function replayDeclaration(): Promise<CapabilityDeclaration<"replay">> {
  const sample = await createReplayAdapter().capabilities({
    family: "replay",
    instanceId: v.parse(ExecutorInstanceIdSchema, "replay"),
  });
  if (sample.kind !== "ok") throw Error("The replay adapter gave no capability declaration");
  return sample.value;
}

export function adapterInvoke<F extends AdapterFamily, Handle extends object>(
  run: (
    target: AdapterSession<F, Handle> | AdapterInstance<F>,
    command: AdapterCommand,
  ) => Promise<AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>>,
): ProviderAdapter<F, Handle>["invoke"] {
  const invoke = (
    target: AdapterSession<F, Handle> | AdapterInstance<F>,
    _permit: unknown,
    command: AdapterCommand,
  ) => run(target, command);
  return invoke as ProviderAdapter<F, Handle>["invoke"];
}

export function eventQueue<Payload extends { kind: string }>() {
  const pushed: Payload[] = [];
  let wake = Promise.withResolvers<void>();
  let closed = false;
  return {
    push(payload: Payload) {
      pushed.push(payload);
      wake.resolve();
    },
    close() {
      closed = true;
      wake.resolve();
    },
    get closed() {
      return closed;
    },
    async *read(): AsyncGenerator<{ position: number; payload: Payload }, void, void> {
      for (let offset = 0; ; ) {
        const payload = pushed[offset];
        if (payload) {
          offset++;
          yield { position: offset, payload };
          if (payload.kind === "roundEnded") return;
          continue;
        }
        if (closed) return;
        await wake.promise;
        wake = Promise.withResolvers<void>();
      }
    },
  };
}
