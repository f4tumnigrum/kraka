import { expect, test } from "bun:test";
import { afterLastWindow, parseQuitChoice, quitPlan, trayWanted } from "./residency";

test("closing the last window keeps the app in the background only while work needs it", () => {
  expect(afterLastWindow("win32", true)).toBe("background");
  expect(afterLastWindow("linux", true)).toBe("background");
  expect(afterLastWindow("darwin", true)).toBe("background");
  expect(afterLastWindow("win32", false)).toBe("quit");
  expect(afterLastWindow("linux", false)).toBe("quit");
  expect(afterLastWindow("darwin", false)).toBe("dock");
});

test("the tray item is shown only for background work", () => {
  expect(trayWanted(true, true)).toBe(true);
  expect(trayWanted(true, false)).toBe(false);
  expect(trayWanted(false, true)).toBe(false);
});

test("quitting asks only while rounds run and follows the remembered choice", () => {
  expect(quitPlan(0, "ask")).toBe("exit");
  expect(quitPlan(0, "stop")).toBe("exit");
  expect(quitPlan(2, "ask")).toBe("ask");
  expect(quitPlan(2, "stop")).toBe("stop");
  expect(quitPlan(2, "keep")).toBe("leave");
  expect(parseQuitChoice("keep")).toBe("keep");
  expect(parseQuitChoice("later")).toBe("ask");
  expect(parseQuitChoice(undefined)).toBe("ask");
});
