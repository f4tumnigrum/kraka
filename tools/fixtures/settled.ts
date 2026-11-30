// Bun's `expect(promise).rejects` and `.resolves` do not wait asynchronously. The assertion runs
// a nested event loop until the promise settles, and on Windows that loop receives no data from
// child process pipes, so a promise that depends on a child's answer only ends at its deadline.
// These helpers wait for the promise first. The assertion then sees a settled result.

/** Use as `expect(await settled(promise)).toThrow("reason")`. */
export async function settled<T>(promise: PromiseLike<T>): Promise<() => T> {
  try {
    const value = await promise;
    return () => value;
  } catch (error) {
    return () => {
      throw error;
    };
  }
}

/** The rejection reason, for matchers other than `toThrow`. A promise that resolves fails here. */
export async function rejection(promise: PromiseLike<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw Error("Expected the promise to reject, but it resolved");
}
