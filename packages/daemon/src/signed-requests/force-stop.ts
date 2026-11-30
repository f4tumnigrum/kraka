import type { Handler } from "./context";
export const forceStop: Handler<"round.forceStop" | "round.forceStopStatus"> = (
  m,
  { principal, store },
) =>
  store.services.forceStops.command(
    { actor: principal, transaction: store, commandId: m.commandId },
    m,
  );
