import { expect, test } from "bun:test";
import { patchLines } from "./patch";

test("a patch becomes numbered lines, with file headers and markers dropped", () => {
  const lines = patchLines(
    [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1111111..2222222 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -10,4 +10,5 @@ function load() {",
      "   const one = 1;",
      "-  return one;",
      "+  const two = 2;",
      "+  return one + two;",
      " }",
      "\\ No newline at end of file",
      "@@ -40 +41 @@",
      "-old",
      "+new",
      "",
    ].join("\n"),
  );
  expect(lines).toEqual([
    { kind: "hunk", heading: "function load() {" },
    { kind: "context", text: "  const one = 1;", old: 10, new: 10 },
    { kind: "removed", text: "  return one;", old: 11, new: null },
    { kind: "added", text: "  const two = 2;", old: null, new: 11 },
    { kind: "added", text: "  return one + two;", old: null, new: 12 },
    { kind: "context", text: "}", old: 12, new: 13 },
    { kind: "hunk", heading: "" },
    { kind: "removed", text: "old", old: 40, new: null },
    { kind: "added", text: "new", old: null, new: 41 },
  ]);
});

test("an empty line inside a hunk is context, and text before the first hunk is ignored", () => {
  expect(patchLines("notes\n@@ -1,2 +1,2 @@\n\n-a\n+b")).toEqual([
    { kind: "hunk", heading: "" },
    { kind: "context", text: "", old: 1, new: 1 },
    { kind: "removed", text: "a", old: 2, new: null },
    { kind: "added", text: "b", old: null, new: 2 },
  ]);
  expect(patchLines("")).toEqual([]);
});
