import { expect, test } from "bun:test";
import { launchLine, launchWords, modeChoices, variableNameValid } from "./executor-config";

test("launch arguments split on spaces and keep quoted words whole", () => {
  expect(launchWords("  --chrome --name 'two words' \"\" -x")).toEqual([
    "--chrome",
    "--name",
    "two words",
    "",
    "-x",
  ]);
  expect(launchWords("")).toEqual([]);
});

test("a launch line reads back as the same arguments", () => {
  const words = ["--flag", "two words", "", "plain"];
  expect(launchWords(launchLine(words))).toEqual(words);
});

test("a variable name starts with a letter or underscore", () => {
  expect(["API_KEY", "_x", "a1"].map(variableNameValid)).toEqual([true, true, true]);
  expect(["1A", "A-B", "", "A B"].map(variableNameValid)).toEqual([false, false, false, false]);
});

test("the starting mode can never exceed the ceiling", () => {
  expect(modeChoices("ask")).toEqual(["ask"]);
  expect(modeChoices("edits")).toEqual(["ask", "edits"]);
  expect(modeChoices("open")).toEqual(["ask", "edits", "open"]);
});
