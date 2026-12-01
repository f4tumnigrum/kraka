import type { SourceHandler } from "./context";
export const forceStop: SourceHandler<"round.forceStop" | "round.forceStopStatus"> = (
  m,
  { principal, store },
) =>
  store.services.forceStops.command(
    { actor: principal, transaction: store, commandId: m.commandId },
    m,
  );
