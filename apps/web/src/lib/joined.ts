import type { Readable } from "../platform/contract";

export function joined<M, T, R>(
  list: Readable<readonly M[]>,
  pick: (member: M) => Readable<T>,
  build: (entries: readonly (readonly [M, T])[]) => R,
): Readable<R> {
  let members: readonly M[] | null = null;
  let values: readonly T[] = [];
  let result: R | undefined;
  const get = (): R => {
    const now = list.get();
    const read = now.map((member) => pick(member).get());
    if (
      result !== undefined &&
      now === members &&
      read.length === values.length &&
      read.every((value, index) => Object.is(value, values[index]))
    )
      return result;
    members = now;
    values = read;
    result = build(now.map((member, index) => [member, read[index] as T] as const));
    return result;
  };
  const subscribe = (listener: () => void): (() => void) => {
    let inner: (() => void)[] = [];
    const follow = (): void => {
      for (const stop of inner) stop();
      inner = list.get().map((member) => pick(member).subscribe(listener));
    };
    follow();
    const outer = list.subscribe(() => {
      follow();
      listener();
    });
    return () => {
      outer();
      for (const stop of inner) stop();
      inner = [];
    };
  };
  return { get, subscribe };
}
