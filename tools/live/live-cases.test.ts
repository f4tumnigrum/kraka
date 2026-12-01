import { expect, test } from "bun:test";
import {
  declarationFor,
  junitOutcomes,
  type LiveDeclaration,
  type LiveOutcome,
  liveDeclaration,
  liveDeclarations,
  liveShortfall,
  liveShortfalls,
  passedTitles,
  runShortfalls,
} from "./live-cases";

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

// The declarations, as written in the comment lines that open a suite.

test("the single-line declaration every ordinary suite carries is read as required groups", () => {
  expect(
    liveDeclarations('// Live cases 2; required groups ["1.", "2."]\n// Live shell bash\nx;'),
  ).toEqual([
    { line: 1, cases: 2, skips: "none", titles: { kind: "groups", prefixes: ["1.", "2."] } },
  ]);
  // The declaration may follow another comment line, as in terminal.live.test.ts.
  expect(
    liveDeclarations("// Live junit terminal.xml\n// Live cases 4; required groups []\n"),
  ).toEqual([{ line: 2, cases: 4, skips: "none", titles: { kind: "groups", prefixes: [] } }]);
});

test("exact names may continue over the comment lines that follow", () => {
  const source = [
    "// Live cases 2; exact names [",
    '//   "1. Save, return and close (S-CONN-001)",',
    '//   "native > 2. Desktop\'s last window"',
    "// ]",
    "// Live shell bash",
    'import { test } from "bun:test";',
  ].join("\n");
  expect(liveDeclarations(source)).toEqual([
    {
      line: 1,
      cases: 2,
      skips: "none",
      titles: {
        kind: "names",
        names: ["1. Save, return and close (S-CONN-001)", "native > 2. Desktop's last window"],
      },
    },
  ]);
  expect(liveDeclarations('// Live cases 1; exact names ["only"]\r\nx;')[0]?.titles).toEqual({
    kind: "names",
    names: ["only"],
  });
});

test("`when` and `skips allowed` are read, one declaration per value", () => {
  const source = [
    '// Live cases 4 when KRAKA_BROWSER_CASES=native; required groups ["native 1."]',
    '// Live cases 1 when KRAKA_BROWSER_CASES=routed; skips allowed; exact names ["routed 1. x"]',
    "x;",
  ].join("\n");
  expect(liveDeclarations(source)).toEqual([
    {
      line: 1,
      cases: 4,
      when: { name: "KRAKA_BROWSER_CASES", value: "native" },
      skips: "none",
      titles: { kind: "groups", prefixes: ["native 1."] },
    },
    {
      line: 2,
      cases: 1,
      when: { name: "KRAKA_BROWSER_CASES", value: "routed" },
      skips: "allowed",
      titles: { kind: "names", names: ["routed 1. x"] },
    },
  ]);
});

test("a declaration below the first line of code is not read", () => {
  expect(liveDeclarations('import "x";\n// Live cases 1; required groups []\n')).toEqual([]);
  expect(liveDeclarations("")).toEqual([]);
});

test("a declaration that cannot be read, or that contradicts itself, is refused", () => {
  const refused = (source: string) => {
    try {
      liveDeclarations(source);
    } catch (error) {
      return error instanceof Error ? error.message : "";
    }
    return "accepted";
  };
  expect(refused("// Live cases two; required groups []")).toBe(
    "line 1: cannot read the live case declaration",
  );
  expect(refused("// Live cases 2; names [1]")).toBe(
    "line 1: cannot read the live case declaration",
  );
  expect(refused('// Live cases 1; skips allowed when A=b; required groups ["1."]')).toBe(
    "line 1: cannot read the live case declaration",
  );
  expect(refused('// Live cases 1; required groups ["1."')).toBe(
    "line 1: the titles are not a JSON array of strings",
  );
  expect(refused("// Live cases 1; required groups [1]")).toBe(
    "line 1: the titles are not a JSON array of strings",
  );
  // An open array does not swallow the next declaration.
  expect(refused('// Live cases 1; exact names ["a",\n// Live shell bash\n//   "b"]')).toBe(
    "line 1: the titles are not a JSON array of strings",
  );
  expect(refused('// Live cases 3; exact names ["a", "b"]')).toBe(
    "line 1: 3 cases are declared with 2 exact names",
  );
  expect(refused('// Live cases 1; required groups ["1.", "2."]')).toBe(
    "line 1: 1 cases cannot pass 2 required groups",
  );
  expect(refused('// Live cases 2; required groups ["1.", "1."]')).toBe(
    "line 1: a required group is listed twice",
  );
  expect(refused("// Live cases 1; required groups []\n// Live cases 2; required groups []")).toBe(
    "several live case declarations must each state `when` with one variable",
  );
  expect(
    refused("// Live cases 1 when A=x; required groups []\n// Live cases 2; required groups []"),
  ).toBe("several live case declarations must each state `when` with one variable");
  expect(
    refused(
      "// Live cases 1 when A=x; required groups []\n// Live cases 2 when B=y; required groups []",
    ),
  ).toBe("several live case declarations must each state `when` with one variable");
  expect(
    refused(
      "// Live cases 1 when A=x; required groups []\n// Live cases 2 when A=x; required groups []",
    ),
  ).toBe("two live case declarations state the same `when` value");
});

test("the declaration for a run is chosen by the `when` variable, which must be set to a declared value", () => {
  const source = [
    "// Live cases 4 when KRAKA_LINK_CASES=native; required groups []",
    "// Live cases 3 when KRAKA_LINK_CASES=routed; required groups []",
  ].join("\n");
  const chosen = (env: Record<string, string>) => {
    try {
      return declarationFor(source, env).cases;
    } catch (error) {
      return error instanceof Error ? error.message : "";
    }
  };
  expect(chosen({ KRAKA_LINK_CASES: "native" })).toBe(4);
  expect(chosen({ KRAKA_LINK_CASES: "routed" })).toBe(3);
  expect(chosen({})).toBe(
    "declares its cases by KRAKA_LINK_CASES, which must be one of: native, routed. It is not set",
  );
  expect(chosen({ KRAKA_LINK_CASES: "loopback" })).toBe(
    'declares its cases by KRAKA_LINK_CASES, which must be one of: native, routed. It is "loopback"',
  );
  expect(declarationFor("// Live cases 1; required groups []", {}).cases).toBe(1);
  expect(() => declarationFor('import "x";', {})).toThrow("has no live case declaration");
});

// The report, in the shape Bun 1.4.5 writes it.

const report = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="bun test" tests="0" assertions="0" failures="0" skipped="0" time="1">\n${body}\n</testsuites>\n`;
const fileSuite = (file: string, body: string) =>
  `<testsuite name="${file}" file="${file}" tests="0" assertions="0" failures="0" skipped="0" time="0" hostname="h">\n${body}\n</testsuite>`;
const block = (name: string, body: string) =>
  `<testsuite name="${name}" file="tools/live/x.live.test.ts" line="15" tests="0" assertions="0" failures="0" skipped="0" time="0" hostname="h">\n${body}\n</testsuite>`;
const passing = (name: string, file = "tools/live/x.live.test.ts") =>
  `<testcase name="${name}" classname="" time="0.5" file="${file}" line="3" assertions="2" />`;
const skipping = (name: string) =>
  `<testcase name="${name}" classname="" time="0" file="tools/live/x.live.test.ts" assertions="0">\n<skipped />\n</testcase>`;
const failing = (name: string, tag = "failure") =>
  `<testcase name="${name}" classname="" time="0.1" file="tools/live/x.live.test.ts" line="9" assertions="1">\n<${tag} type="AssertionError" />\n</testcase>`;
const one = (...cases: string[]) =>
  report(fileSuite("tools/live/x.live.test.ts", cases.join("\n")));

test("a junit report becomes one outcome per case, with its describe blocks and state", () => {
  const xml = one(
    passing("1. Desktop&apos;s last window &amp; &quot;more&quot; &lt;x&gt; &#65;&#x42;"),
    block(
      "native service",
      [
        skipping("(unnamed)"),
        block("inner", passing("2. nested")),
        failing("3. broken"),
        failing("4. threw", "error"),
      ].join("\n"),
    ),
    skipping("5. skipped"),
  );
  expect(junitOutcomes(xml)).toEqual([
    {
      file: "tools/live/x.live.test.ts",
      path: [],
      name: '1. Desktop\'s last window & "more" <x> AB',
      state: "pass",
    },
    {
      file: "tools/live/x.live.test.ts",
      path: ["native service"],
      name: "(unnamed)",
      state: "skip",
    },
    {
      file: "tools/live/x.live.test.ts",
      path: ["native service", "inner"],
      name: "2. nested",
      state: "pass",
    },
    {
      file: "tools/live/x.live.test.ts",
      path: ["native service"],
      name: "3. broken",
      state: "fail",
    },
    {
      file: "tools/live/x.live.test.ts",
      path: ["native service"],
      name: "4. threw",
      state: "fail",
    },
    { file: "tools/live/x.live.test.ts", path: [], name: "5. skipped", state: "skip" },
  ]);
});

test("text that is not a complete report with at least one case is refused", () => {
  expect(() => junitOutcomes("")).toThrow("the junit report has no testsuites element");
  expect(() => junitOutcomes("not xml at all")).toThrow(
    "the junit report has no testsuites element",
  );
  expect(() => junitOutcomes(report(""))).toThrow("the junit report holds no test case");
  expect(() => junitOutcomes(report(fileSuite("tools/live/x.live.test.ts", "")))).toThrow(
    "the junit report holds no test case",
  );
  // A report cut off while it was being written.
  const cut = one(passing("1. a"), skipping("2. b"));
  expect(() => junitOutcomes(cut.slice(0, cut.indexOf("</testsuite>")))).toThrow(
    "the junit report ends inside an open element",
  );
  expect(() => junitOutcomes(cut.slice(0, cut.indexOf("<skipped")))).toThrow(
    "the junit report ends inside an open element",
  );
  expect(() => junitOutcomes(report("</testsuite>" + passing("1. a")))).toThrow(
    "the junit report closes a suite it did not open",
  );
});

// One declaration against the outcomes of one run.

const groups = (cases: number, prefixes: string[], skips: "none" | "allowed" = "none") =>
  ({ line: 1, cases, skips, titles: { kind: "groups", prefixes } }) satisfies LiveDeclaration;
const names = (list: string[], skips: "none" | "allowed" = "none") =>
  ({
    line: 1,
    cases: list.length,
    skips,
    titles: { kind: "names", names: list },
  }) satisfies LiveDeclaration;
const outcome = (title: string, state: LiveOutcome["state"] = "pass"): LiveOutcome => {
  const parts = title.split(" > ");
  return {
    file: "tools/live/x.live.test.ts",
    path: parts.slice(0, -1),
    name: parts.at(-1) ?? "",
    state,
  };
};

test("required groups: the count holds and each group has a passing case", () => {
  const declared = groups(2, ["1.", "2."]);
  expect(liveShortfalls(declared, [outcome("1. a"), outcome("block > 2. b")])).toEqual([]);
  // One group fewer.
  expect(liveShortfalls(declared, [outcome("1. a")])).toEqual([
    "expected 2 passing cases, saw 1",
    'is missing passing groups ["2."]',
  ]);
  expect(liveShortfalls(declared, [outcome("1. a"), outcome("2b. b")])).toEqual([
    'is missing passing groups ["2."]',
  ]);
  expect(liveShortfalls(declared, [outcome("1. a"), outcome("2. b"), outcome("3. c")])).toEqual([
    "expected 2 passing cases, saw 3",
  ]);
  expect(liveShortfalls(groups(1, []), [outcome("anything")])).toEqual([]);
});

test("a group that names a describe block is compared with the whole path", () => {
  const declared = groups(1, ["routed installed desktop handoff > handoff 1."], "allowed");
  expect(
    liveShortfalls(declared, [outcome("routed installed desktop handoff > handoff 1. pairs")]),
  ).toEqual([]);
  expect(liveShortfalls(declared, [outcome("loopback rehearsal > handoff 1. pairs")])).toEqual([
    'is missing passing groups ["routed installed desktop handoff > handoff 1."]',
  ]);
  expect(liveShortfalls(declared, [outcome("handoff 1. pairs")])).toEqual([
    'is missing passing groups ["routed installed desktop handoff > handoff 1."]',
  ]);
});

test("exact names: the passing titles are the declared ones, each once", () => {
  const declared = names(["1. Save (S-CONN-001)", "2. Wrong key"]);
  expect(
    liveShortfalls(declared, [
      outcome("desktop SSH route > 2. Wrong key"),
      outcome("1. Save (S-CONN-001)"),
    ]),
  ).toEqual([]);
  // A renamed case.
  expect(
    liveShortfalls(declared, [outcome("1. Save (S-CONN-001)"), outcome("2. Wrong host key")]),
  ).toEqual([
    'is missing passing cases ["2. Wrong key"]',
    'passed cases its declaration does not name ["2. Wrong host key"]',
  ]);
  // A title that merely starts with a declared name is not it.
  expect(liveShortfalls(names(["1. Save"]), [outcome("1. Save and close")])).toEqual([
    'is missing passing cases ["1. Save"]',
    'passed cases its declaration does not name ["1. Save and close"]',
  ]);
  // The same title twice does not stand for two declared names.
  expect(
    liveShortfalls(declared, [outcome("1. Save (S-CONN-001)"), outcome("1. Save (S-CONN-001)")]),
  ).toEqual([
    'is missing passing cases ["2. Wrong key"]',
    'passed cases its declaration does not name ["1. Save (S-CONN-001)"]',
  ]);
  expect(liveShortfalls(declared, [outcome("1. Save (S-CONN-001)")])).toEqual([
    "expected 2 passing cases, saw 1",
    'is missing passing cases ["2. Wrong key"]',
  ]);
});

test("an exact name with a describe block is not met by the same case in another block", () => {
  const declared = names(["routed > 3. Archived history"], "allowed");
  expect(liveShortfalls(declared, [outcome("routed > 3. Archived history")])).toEqual([]);
  expect(liveShortfalls(declared, [outcome("loopback rehearsal > 3. Archived history")])).toEqual([
    'is missing passing cases ["routed > 3. Archived history"]',
    'passed cases its declaration does not name ["loopback rehearsal > 3. Archived history"]',
  ]);
});

test("one more skipped case fails unless the declaration allows skips", () => {
  const ran = [outcome("1. a"), outcome("2. b")];
  const skipped = [...ran, outcome("3. c", "skip")];
  expect(liveShortfalls(groups(2, ["1.", "2."]), skipped)).toEqual(['skipped 1 cases ["3. c"]']);
  expect(liveShortfalls(names(["1. a", "2. b"]), skipped)).toEqual(['skipped 1 cases ["3. c"]']);
  // Bun reports the hooks of a describe block it skips whole as unnamed skipped cases.
  expect(liveShortfalls(groups(2, []), [...ran, outcome("block > (unnamed)", "skip")])).toEqual([
    'skipped 1 cases ["block > (unnamed)"]',
  ]);
  expect(liveShortfalls(groups(2, ["1.", "2."], "allowed"), skipped)).toEqual([]);
  expect(liveShortfalls(names(["1. a", "2. b"], "allowed"), skipped)).toEqual([]);
  // Allowing skips does not excuse a declared case that was skipped.
  expect(
    liveShortfalls(names(["1. a", "2. b"], "allowed"), [outcome("1. a"), outcome("2. b", "skip")]),
  ).toEqual(["expected 2 passing cases, saw 1", 'is missing passing cases ["2. b"]']);
});

test("a failed case fails the run whatever else holds", () => {
  const ran = [outcome("1. a"), outcome("2. b"), outcome("block > 3. c", "fail")];
  expect(liveShortfalls(groups(2, ["1.", "2."]), ran)).toEqual([
    'has 1 failed cases ["block > 3. c"]',
  ]);
  expect(liveShortfalls(names(["1. a", "2. b"], "allowed"), ran)).toEqual([
    'has 1 failed cases ["block > 3. c"]',
  ]);
});

// One finished run: its exit code and the report it left.

const run = (changes: Partial<Parameters<typeof runShortfalls>[0]> = {}) =>
  runShortfalls({
    suite: "tools/live/x.live.test.ts",
    source: '// Live cases 2; required groups ["1.", "2."]\n',
    env: {},
    exitCode: 0,
    junit: one(passing("1. a"), passing("2. b")),
    ...changes,
  });

test("a run is verified by a zero exit code and a report that meets the declaration", () => {
  expect(run()).toEqual([]);
  expect(run({ junit: one(passing("1. a")) })).toEqual([
    "expected 2 passing cases, saw 1",
    'is missing passing groups ["2."]',
  ]);
  expect(run({ junit: one(passing("1. a"), passing("2. b"), skipping("3. c")) })).toEqual([
    'skipped 1 cases ["3. c"]',
  ]);
  expect(run({ junit: one(passing("1. a"), passing("2. b"), failing("3. c")) })).toEqual([
    'has 1 failed cases ["3. c"]',
  ]);
});

test("a non-zero exit code fails the run even when the report shows every case passing", () => {
  expect(run({ exitCode: 1 })).toEqual(["exited with 1"]);
  expect(run({ exitCode: null })).toEqual(["exited with null"]);
});

test("a report that is missing, empty or unreadable fails the run", () => {
  expect(run({ junit: undefined })).toEqual(["wrote no junit report"]);
  expect(run({ junit: "" })).toEqual(["the junit report has no testsuites element"]);
  expect(run({ junit: report("") })).toEqual(["the junit report holds no test case"]);
  expect(run({ junit: one(passing("1. a"), passing("2. b")).slice(0, -30) })).toEqual([
    "the junit report ends inside an open element",
  ]);
});

test("cases of another test file in the report fail the run", () => {
  const other = "tools/live/y.live.test.ts";
  const junit = report(
    [
      fileSuite("tools/live/x.live.test.ts", [passing("1. a"), passing("2. b")].join("\n")),
      fileSuite(other, passing("1. a", other)),
    ].join("\n"),
  );
  expect(run({ junit })).toEqual([
    'has cases of other files in its junit report ["tools/live/y.live.test.ts"]',
  ]);
  // The suite may be named the way it was passed to the runner.
  expect(run({ suite: "./tools/live/x.live.test.ts" })).toEqual([]);
});

test("a run is not verified without a declaration that holds for it", () => {
  expect(run({ source: 'import "x";' })).toEqual(["has no live case declaration"]);
  expect(run({ source: "// Live cases two; required groups []" })).toEqual([
    "line 1: cannot read the live case declaration",
  ]);
  const source =
    '// Live cases 2 when KRAKA_X=native; required groups ["1.", "2."]\n// Live cases 1 when KRAKA_X=routed; required groups []';
  expect(run({ source, env: { KRAKA_X: "native" } })).toEqual([]);
  expect(run({ source, env: { KRAKA_X: "routed" } })).toEqual(["expected 1 passing cases, saw 2"]);
  expect(run({ source })).toEqual([
    "declares its cases by KRAKA_X, which must be one of: native, routed. It is not set",
  ]);
});
