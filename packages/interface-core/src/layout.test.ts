import { expect, test } from "bun:test";
import {
  clampPanel,
  initialLayout,
  panelBounds,
  panelKey,
  parseLayout,
  sameLayout,
} from "./layout";

test("the side panel keeps its bounds and leaves room for the conversation", () => {
  expect(clampPanel(100)).toBe(panelBounds.min);
  expect(clampPanel(5000)).toBe(panelBounds.max);
  expect(clampPanel(500.4)).toBe(500);
  expect(clampPanel(600, 900)).toBe(900 - panelBounds.lane);
  expect(clampPanel(600, 500)).toBe(panelBounds.min);
});

test("arrow keys resize the side panel from its left edge", () => {
  expect(panelKey("ArrowLeft", 400, false, 2000)).toBe(416);
  expect(panelKey("ArrowRight", 400, true, 2000)).toBe(336);
  expect(panelKey("Home", 400, false, 1000)).toBe(1000 - panelBounds.lane);
  expect(panelKey("End", 400, false, 2000)).toBe(panelBounds.min);
  expect(panelKey("Enter", 400, false, 2000)).toBeNull();
});

test("a saved layout keeps a valid panel width and falls back otherwise", () => {
  expect(parseLayout({ panel: 512 }).panel).toBe(512);
  expect(parseLayout({ panel: "wide" }).panel).toBe(panelBounds.initial);
  expect(parseLayout({ panel: 9999 }).panel).toBe(panelBounds.max);
  expect(sameLayout(initialLayout, { ...initialLayout, panel: 500 })).toBe(false);
});
