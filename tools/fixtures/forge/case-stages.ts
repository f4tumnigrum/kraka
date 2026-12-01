// Records which step a live case is in and how long each step took, and ends the case from
// inside when its budget runs out. Bun's own case timeout abandons the body where it stands:
// cleanup never runs, child processes are left to Bun, and the log does not say which step was open.
export type Stage = (label: string) => void;

export function stageClock() {
  const started = performance.now();
  const marks: { label: string; at: number }[] = [];
  const elapsed = () => Math.round(performance.now() - started);
  return {
    elapsed,
    stage: ((label) => {
      marks.push({ label, at: elapsed() });
    }) satisfies Stage,
    // "label=duration" in order. The last entry is the step that was open when this was read.
    timeline: () =>
      marks.map((mark, i) => `${mark.label}=${(marks[i + 1]?.at ?? elapsed()) - mark.at}ms`),
  };
}

export async function boundedCase<T>(
  name: string,
  limits: { budgetMs: number; unwindMs: number },
  run: (stage: Stage, cancelled: AbortSignal) => Promise<T>,
  // Extra state to print when the case fails, such as observed route events.
  describe: () => string = () => "",
): Promise<T> {
  const clock = stageClock();
  const cancel = new AbortController();
  const work = run(clock.stage, cancel.signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<"expired">((resolve) => {
    timer = setTimeout(() => resolve("expired"), limits.budgetMs);
  });
  let outcome: { value: T } | "expired";
  try {
    outcome = await Promise.race([work.then((value) => ({ value })), expired]);
  } catch (error) {
    console.error(
      `${name} failed after ${clock.elapsed()} ms. Stages: ${clock.timeline().join(", ")}. ${describe()}`,
    );
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (outcome !== "expired") {
    console.log(`${name} stages: ${clock.timeline().join(", ")}`);
    return outcome.value;
  }
  const stages = clock.timeline().join(", ");
  const state = describe();
  // Cancelling stops the case's processes. Its pending waits then fail and its own finally
  // blocks close what it opened, so wait for the body to settle before reporting.
  cancel.abort();
  let unwindTimer: ReturnType<typeof setTimeout> | undefined;
  const unwound = await Promise.race([
    work.then(
      () => "finished",
      (error: unknown) => "stopped with: " + String(error),
    ),
    new Promise<string>((resolve) => {
      unwindTimer = setTimeout(
        () => resolve(`was still running ${limits.unwindMs} ms later`),
        limits.unwindMs,
      );
    }),
  ]);
  clearTimeout(unwindTimer);
  throw Error(
    `${name} did not finish within ${limits.budgetMs} ms. Stages in order, the last one still open: ${stages}. ${state} After cancelling, the case body ${unwound}.`,
  );
}
