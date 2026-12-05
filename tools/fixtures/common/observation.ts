import { CAPTURE_BOUNDARY_TIMEOUT_MS } from "@kraka/environment";
import { journalObservationMs, pulse } from "../shared/journal";
const observationMs = 4500;
export const sealObservationMs = observationMs + CAPTURE_BOUNDARY_TIMEOUT_MS;
export const dispatchObservationMs = journalObservationMs + CAPTURE_BOUNDARY_TIMEOUT_MS;
export function observation() {
  const signal = pulse();
  return {
    changed: signal.fire,
    async until(predicate: () => boolean, label: string, ms = observationMs) {
      const deadline = performance.now() + ms;
      while (!predicate()) await signal.next(deadline, label);
    },
  };
}
