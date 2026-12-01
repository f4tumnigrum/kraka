import { CAPTURE_BOUNDARY_TIMEOUT_MS } from "@kraka/environment";
import { journalObservationMs } from "../shared/journal";
import { within } from "../shared/replay-process";
const observationMs = 4500;
// A round is sealed only after its checkpoint capture, and the environment allows that capture
// CAPTURE_BOUNDARY_TIMEOUT_MS once it holds the directory. A wait for a sealed round gets the
// ordinary observation margin plus one capture.
export const sealObservationMs = observationMs + CAPTURE_BOUNDARY_TIMEOUT_MS;
// S16 records a before boundary prior to delivery. Dispatch gets the journal's observation margin plus one capture.
export const dispatchObservationMs = journalObservationMs + CAPTURE_BOUNDARY_TIMEOUT_MS;
export function observation() {
  let next = Promise.withResolvers<void>();
  return {
    changed() {
      const previous = next;
      next = Promise.withResolvers<void>();
      previous.resolve();
    },
    async until(predicate: () => boolean, label: string, ms = observationMs) {
      const deadline = performance.now() + ms;
      while (!predicate())
        await within(next.promise, Math.max(0, deadline - performance.now()), label);
    },
  };
}
