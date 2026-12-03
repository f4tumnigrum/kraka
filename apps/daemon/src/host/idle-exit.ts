import type { EnvironmentStore } from "@kraka/environment";

export type IdleFacts = {
  minutes: number | null;
  rounds: number;
  busy: boolean;
  connections: number;
  tailscaleReach: boolean;
  scheduled: boolean;
};

export function holdsOpen(facts: IdleFacts) {
  return (
    facts.minutes === null ||
    facts.rounds > 0 ||
    facts.busy ||
    facts.connections > 0 ||
    facts.tailscaleReach ||
    facts.scheduled
  );
}

export function scheduledWork(store: Pick<EnvironmentStore, "db">) {
  try {
    return !!store.db.query("SELECT 1 FROM scheduled_due LIMIT 1").get();
  } catch {
    return true;
  }
}

export function watchIdle(input: {
  facts: () => IdleFacts;
  exit: () => void;
  now?: () => number;
  everyMs?: number;
}) {
  const now = input.now ?? Date.now;
  let since = now();
  let done = false;
  const tick = () => {
    if (done) return;
    const facts = input.facts();
    if (holdsOpen(facts) || facts.minutes === null) {
      since = now();
      return;
    }
    if (now() - since >= facts.minutes * 60_000) {
      done = true;
      clearInterval(timer);
      input.exit();
    }
  };
  const timer = setInterval(tick, input.everyMs ?? 15_000);
  return {
    tick,
    stop() {
      done = true;
      clearInterval(timer);
    },
  };
}
