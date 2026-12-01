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

// Pieces that the stand-in executor families of the test fixtures share. A stand-in family is
// an ExecutorFamily a fixture writes so that a case controls what the executor does.

/**
 * The replay adapter's capability declaration. A stand-in family starts from it and changes the
 * entries its cases need.
 */
export async function replayDeclaration(): Promise<CapabilityDeclaration<"replay">> {
  const sample = await createReplayAdapter().capabilities({
    family: "replay",
    instanceId: v.parse(ExecutorInstanceIdSchema, "replay"),
  });
  if (sample.kind !== "ok") throw Error("The replay adapter gave no capability declaration");
  return sample.value;
}

/**
 * `ProviderAdapter.invoke` declares one signature for an instance service and one for a session
 * command. A stand-in answers both from one function that looks at what it was handed; this
 * gives that function the two signatures. The permit is not passed on: a stand-in admits whatever
 * the environment permitted.
 */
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

/**
 * What a stand-in session has to report, in the order it was pushed. A reader gets every payload
 * from the first one, each with its position counted from 1, and is done after the payload that
 * ends the round or once the queue is closed and read to its end.
 */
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
