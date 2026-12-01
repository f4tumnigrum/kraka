import { within } from "./replay-process";

/** A signal that fires any number of times. */
export function pulse() {
  let waiting = Promise.withResolvers<void>();
  return {
    fire() {
      const fired = waiting;
      waiting = Promise.withResolvers<void>();
      fired.resolve();
    },
    /** The next firing. Rejects with `${description} deadline exceeded` once `deadline` has passed. */
    next(deadline: number, description: string) {
      return within(waiting.promise, Math.max(0, deadline - performance.now()), description);
    },
  };
}
export const journalObservationMs = 7000;
export class Journal<T> {
  readonly items: T[] = [];
  private readonly changed = pulse();
  push(item: T) {
    this.items.push(item);
    this.changed.fire();
  }
  async until(
    predicate: (item: T) => boolean,
    since = 0,
    budgetMs?: number,
    awaited = "a matching item",
  ) {
    const budget = budgetMs ?? journalObservationMs;
    const deadline = performance.now() + budget;
    for (;;) {
      const match = this.items.slice(since).find(predicate);
      if (match !== undefined) return match;
      try {
        await this.changed.next(deadline, "Route observation");
      } catch (cause) {
        const seen = this.items.slice(since);
        throw Error(
          `Route observation deadline exceeded after ${budget} ms waiting for ${awaited}. Observed ${seen.length} items since the wait began; the last ones: ${JSON.stringify(seen.slice(-12).map(itemLabel))}`,
          { cause },
        );
      }
    }
  }
}
// Names an observed item by the fields fixtures use to tell items apart, never by its content.
export function itemLabel(item: unknown) {
  if (!item || typeof item !== "object") return typeof item;
  const labels: string[] = [];
  for (const key of ["kind", "event", "response"]) {
    const value = Reflect.get(item, key);
    if (typeof value === "string") labels.push(value);
  }
  for (const key of ["receipt", "status", "diagnostic"]) {
    const nested = Reflect.get(item, key);
    if (!nested || typeof nested !== "object") continue;
    const kind = Reflect.get(nested, "kind");
    if (typeof kind === "string") labels.push(kind);
  }
  return labels.join(":") || "object";
}
