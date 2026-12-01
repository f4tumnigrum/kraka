import type { CommandReceipt } from "@kraka/protocol";

// A refresh probes the executor. The environment starts the executor up to three times for one
// probe (its version, its app server, its schema) and allows each start 10 s.
export const executorProbeMs = 30000;

type Attempt = {
  send(method: string, payload: unknown, id?: string): Promise<{ receipt: CommandReceipt }>;
  close(): void;
};
const receiptTimeout = /^Command receipt for executor\.refresh .* timed out$/;

/**
 * Sends `executor.refresh` and gives its receipt the time a probe may take.
 *
 * The command client waits 10 s for a receipt, and it closes its connection when a receipt
 * arrives that it no longer waits for. So every attempt gets a connection of its own, and a
 * repeat carries the same command ID: the environment answers it with the first request's receipt.
 */
export async function refreshExecutor<C extends Attempt>(
  payload: object,
  connect: () => Promise<C>,
  options: { budgetMs?: number; now?: () => number } = {},
): Promise<Awaited<ReturnType<C["send"]>>> {
  const budget = options.budgetMs ?? executorProbeMs;
  const now = options.now ?? (() => performance.now());
  const commandId = crypto.randomUUID();
  const started = now();
  for (let attempt = 1; ; attempt++) {
    const client = await connect();
    try {
      // The cast names what `send` of this client type returns; `Attempt` only fixes its minimum.
      return (await client.send("executor.refresh", payload, commandId)) as Awaited<
        ReturnType<C["send"]>
      >;
    } catch (cause) {
      if (!(cause instanceof Error) || !receiptTimeout.test(cause.message)) throw cause;
      const elapsed = Math.round(now() - started);
      if (elapsed >= budget)
        throw Error(
          `executor.refresh ${commandId} had no receipt after ${attempt} attempts over ${elapsed} ms. A probe may take ${budget} ms.`,
          { cause },
        );
    } finally {
      client.close();
    }
  }
}
