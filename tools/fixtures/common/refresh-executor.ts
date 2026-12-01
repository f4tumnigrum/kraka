import type { CommandReceipt } from "@kraka/protocol";

export const executorProbeMs = 30000;

type Attempt = {
  send(method: string, payload: unknown, id?: string): Promise<{ receipt: CommandReceipt }>;
  close(): void;
};
const receiptTimeout = /^Command receipt for executor\.refresh .* timed out$/;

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
