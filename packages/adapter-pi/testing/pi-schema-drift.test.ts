import { expect, test } from "bun:test";
import vendored from "./pi-protocol-1.8.0.json";
import {
  piAssistantEvents,
  piCommandInventory,
  piEventInventory,
  piStopReasons,
  piUiMethods,
} from "../src/native";

const unclassified = (kinds: readonly string[], inventory: Readonly<Record<string, unknown>>) =>
  kinds.filter((kind) => !(kind in inventory));

test("Every Pi 1.8.0 record kind is classified by the adapter inventory", () => {
  expect(vendored.version).toBe("1.8.0");
  expect(unclassified(vendored.events, piEventInventory)).toEqual([]);
  expect(unclassified(vendored.commands, piCommandInventory)).toEqual([]);
  expect(unclassified(vendored.uiMethods, piUiMethods)).toEqual([]);
  expect(unclassified(vendored.assistantMessageEvents, piAssistantEvents)).toEqual([]);
  expect(unclassified(vendored.stopReasons, piStopReasons)).toEqual([]);
}, 5_000);

test("The inventory names no Pi kind the vendored list lacks", () => {
  expect(Object.keys(piEventInventory).filter((k) => !vendored.events.includes(k))).toEqual([]);
  expect(Object.keys(piCommandInventory).filter((k) => !vendored.commands.includes(k))).toEqual([]);
}, 5_000);
