// The table of event handlers is complete by its type. These lines hold the type itself: they
// stop compiling when it is loosened, for instance into a Partial or a Record keyed by string.
import { expect, test } from "bun:test";
import { eventHandlers } from "./executor-events";

const { roundEnded: _without, ...lacking } = eventHandlers;
const swapped = { ...eventHandlers, roundEnded: eventHandlers.roundStarted };
// @ts-expect-error A table that lacks a kind is not a table of event handlers.
export const incomplete: typeof eventHandlers = lacking;
// @ts-expect-error The handler of one kind does not stand in for another.
export const misplaced: typeof eventHandlers = swapped;

test("every kind of event has a handler", () => {
  const entries = Object.entries(eventHandlers);
  expect(entries.length).toBeGreaterThan(0);
  expect(entries.filter(([, handler]) => typeof handler !== "function")).toEqual([]);
}, 5000);
