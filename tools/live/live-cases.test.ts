import { expect, test } from "bun:test";
import { liveDeclaration, liveShortfall, passedTitles } from "./live-cases";

test("a declaration is read from any line of the suite", () => {
  expect(liveDeclaration('// Live cases 2; required groups ["1.", "2."]\nimport "x";')).toEqual({
    cases: 2,
    groups: ["1.", "2."],
  });
  expect(
    liveDeclaration("// Live junit terminal.xml\n// Live cases 4; required groups []\n"),
  ).toEqual({ cases: 4, groups: [] });
  expect(liveDeclaration('import "x";\n')).toBeUndefined();
  expect(liveDeclaration("// Live cases two; required groups []\n")).toBeUndefined();
});

test("passed titles come from the pass lines, without colour or describe blocks", () => {
  const output = [
    "bun test v1.4.5",
    "\u001b[32m(pass)\u001b[0m 1. first case [12.00ms]",
    "(pass) paired device > 2. second case [3.00ms]",
    "(skip) 3. third case",
    "(fail) 4. fourth case [1.00ms]",
    " 2 pass",
  ].join("\r\n");
  expect(passedTitles(output)).toEqual(["1. first case [12.00ms]", "2. second case [3.00ms]"]);
});

test("the passed cases meet a declaration by count and by group prefix", () => {
  const declaration = { cases: 2, groups: ["1.", "2."] };
  expect(liveShortfall(declaration, ["1. first", "2. second"])).toBeUndefined();
  expect(liveShortfall(declaration, ["1. first"])).toBe("expected 2 passing cases, saw 1");
  expect(liveShortfall(declaration, ["1. first", "2. second", "3. third"])).toBe(
    "expected 2 passing cases, saw 3",
  );
  expect(liveShortfall(declaration, ["1. first", "20. other"])).toBe(
    'is missing passing groups ["2."]',
  );
  // A group is a prefix up to a space, so "2." does not accept "2b. …".
  expect(liveShortfall(declaration, ["1. first", "2b. other"])).toBe(
    'is missing passing groups ["2."]',
  );
  expect(liveShortfall({ cases: 1, groups: [] }, ["anything"])).toBeUndefined();
});

test("a skipped case goes unnoticed while the passing count holds", () => {
  const output = "(pass) 1. first [1.00ms]\n(skip) 2. second\n";
  expect(liveShortfall({ cases: 1, groups: ["1."] }, passedTitles(output))).toBeUndefined();
});
