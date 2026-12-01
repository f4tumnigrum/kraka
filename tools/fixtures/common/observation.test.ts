import { expect, test } from "bun:test";
import { rejection } from "../shared/settled";
import { observation } from "./observation";

test("an observation wait returns at once when its condition already holds", async () => {
  const observed = observation();
  observed.changed();
  let checks = 0;
  await observed.until(() => ++checks > 0, "a condition that holds");
  expect(checks).toBe(1);
}, 30000);
test("an observation wait checks its condition again at every change", async () => {
  const observed = observation();
  let installed = 0,
    done = false;
  const waiting = observed
    .until(() => installed === 2, "the second installation", 2000)
    .then(() => {
      done = true;
    });
  installed = 1;
  observed.changed();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(done).toBe(false);
  installed = 2;
  observed.changed();
  await waiting;
  expect(done).toBe(true);
}, 30000);
test("an observation wait that runs out names what it waited for", async () => {
  const observed = observation();
  const failure = await rejection(observed.until(() => false, "the installed head", 20));
  expect(failure).toBeInstanceOf(Error);
  expect((failure as Error).message).toBe("the installed head deadline exceeded");
}, 30000);
test("an observation wait passes on what its condition throws", async () => {
  const observed = observation();
  const failure = Error("the reader failed");
  let failed = false;
  const waiting = observed.until(
    () => {
      if (failed) throw failure;
      return false;
    },
    "a page",
    2000,
  );
  failed = true;
  observed.changed();
  expect(await rejection(waiting)).toBe(failure);
}, 30000);
