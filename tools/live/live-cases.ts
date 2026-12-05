import { resolve } from "node:path";
import * as v from "valibot";

export const ordinarySuites = "tools/live/*.live.test.ts";
export const liveSuites = "tools/live/**/*.live.test.ts";

export type LiveDeclaration = {
  line: number;
  cases: number;
  when?: { name: string; value: string };
  skips: "none" | "allowed";
  titles: { kind: "groups"; prefixes: string[] } | { kind: "names"; names: string[] };
};

export type LiveOutcome = {
  file: string;
  path: string[];
  name: string;
  state: "pass" | "skip" | "fail";
};

const declarationStart =
  /^\/\/ Live cases (\d+)(?: when ([A-Za-z_][A-Za-z0-9_]*)=([\w.-]+))?(; skips allowed)?; (required groups|exact names) (\[.*)$/;

export function liveDeclarations(source: string): LiveDeclaration[] {
  const lines = source.split(/\r?\n/);
  const end = lines.findIndex((line) => !line.startsWith("//"));
  const header = end === -1 ? lines : lines.slice(0, end);
  const declarations: LiveDeclaration[] = [];
  for (let index = 0; index < header.length; index++) {
    const line = header[index] ?? "";
    if (!line.startsWith("// Live cases")) continue;
    const at = "line " + (index + 1);
    const start = declarationStart.exec(line);
    if (!start) throw Error(`${at}: cannot read the live case declaration`);
    let text = start[6] ?? "";
    let titles = titleList(text);
    let next = index + 1;
    while (!titles && next < header.length && !header[next]?.startsWith("// Live ")) {
      text += "\n" + (header[next] ?? "").slice(2);
      titles = titleList(text);
      next++;
    }
    if (!titles) throw Error(`${at}: the titles are not a JSON array of strings`);
    const cases = Number(start[1]);
    const exact = start[5] === "exact names";
    if (exact && titles.length !== cases)
      throw Error(`${at}: ${cases} cases are declared with ${titles.length} exact names`);
    if (titles.length > cases)
      throw Error(`${at}: ${cases} cases cannot pass ${titles.length} required groups`);
    if (new Set(titles).size !== titles.length && !exact)
      throw Error(`${at}: a required group is listed twice`);
    declarations.push({
      line: index + 1,
      cases,
      ...(start[2] ? { when: { name: start[2], value: start[3] ?? "" } } : {}),
      skips: start[4] ? "allowed" : "none",
      titles: exact ? { kind: "names", names: titles } : { kind: "groups", prefixes: titles },
    });
  }
  if (declarations.length > 1) {
    const names = new Set(declarations.map((declaration) => declaration.when?.name));
    if (names.has(undefined) || names.size !== 1)
      throw Error("several live case declarations must each state `when` with one variable");
    const values = declarations.map((declaration) => declaration.when?.value);
    if (new Set(values).size !== values.length)
      throw Error("two live case declarations state the same `when` value");
  }
  return declarations;
}

function titleList(text: string): string[] | undefined {
  try {
    const parsed = v.safeParse(v.array(v.string()), JSON.parse(text));
    return parsed.success ? parsed.output : undefined;
  } catch {
    return;
  }
}

export function declarationFor(
  source: string,
  env: Record<string, string | undefined>,
): LiveDeclaration {
  const declarations = liveDeclarations(source);
  const [first] = declarations;
  if (!first) throw Error("has no live case declaration");
  if (!first.when) return first;
  const { name } = first.when;
  const found = declarations.find((declaration) => declaration.when?.value === env[name]);
  if (found) return found;
  const values = declarations.map((declaration) => declaration.when?.value).join(", ");
  throw Error(
    `declares its cases by ${name}, which must be one of: ${values}. It is ` +
      (env[name] === undefined ? "not set" : JSON.stringify(env[name])),
  );
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescaped = (text: string) =>
  text.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (whole, entity: string) =>
    entity.startsWith("#x")
      ? String.fromCodePoint(Number.parseInt(entity.slice(2), 16))
      : entity.startsWith("#")
        ? String.fromCodePoint(Number(entity.slice(1)))
        : (entities[entity] ?? whole),
  );
function attributes(text: string) {
  const found: Record<string, string> = {};
  for (const [, name, value] of text.matchAll(/([\w:-]+)="([^"]*)"/g))
    if (name) found[name] = unescaped(value ?? "");
  return found;
}

export function junitOutcomes(xml: string): LiveOutcome[] {
  if (!/<testsuites[\s>]/.test(xml)) throw Error("the junit report has no testsuites element");
  const outcomes: LiveOutcome[] = [];
  const blocks: (string | undefined)[] = [];
  const element =
    /<(testsuite|testcase)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>|<\/(testsuite|testcase)>|<(skipped|failure|error)[\s/>]/g;
  let open: LiveOutcome | undefined;
  for (const [, opened, attributeText, selfClosed, closed, verdict] of xml.matchAll(element)) {
    if (opened === "testsuite") {
      const suite = attributes(attributeText ?? "");
      if (!selfClosed) blocks.push(suite.line === undefined ? undefined : (suite.name ?? ""));
    } else if (opened === "testcase") {
      const testcase = attributes(attributeText ?? "");
      if (open) throw Error("the junit report nests one test case in another");
      const outcome: LiveOutcome = {
        file: testcase.file ?? "",
        path: blocks.filter((block) => block !== undefined),
        name: testcase.name ?? "",
        state: "pass",
      };
      outcomes.push(outcome);
      if (!selfClosed) open = outcome;
    } else if (closed === "testsuite") {
      if (!blocks.length) throw Error("the junit report closes a suite it did not open");
      blocks.pop();
    } else if (closed === "testcase") {
      open = undefined;
    } else if (verdict && open) {
      if (verdict === "skipped") {
        if (open.state === "pass") open.state = "skip";
      } else open.state = "fail";
    }
  }
  if (open || blocks.length) throw Error("the junit report ends inside an open element");
  if (!outcomes.length) throw Error("the junit report holds no test case");
  return outcomes;
}

function sameFile(left: string, right: string) {
  const [a, b] = [left, right].map((path) => resolve(path).replaceAll("\\", "/"));
  return process.platform === "win32" ? a?.toLowerCase() === b?.toLowerCase() : a === b;
}

const fullTitle = (outcome: LiveOutcome) => [...outcome.path, outcome.name].join(" > ");
const titleFor = (declared: string, outcome: LiveOutcome) =>
  declared.includes(" > ") ? fullTitle(outcome) : outcome.name;

export function liveShortfalls(declaration: LiveDeclaration, outcomes: LiveOutcome[]): string[] {
  const shortfalls: string[] = [];
  const titles = (state: LiveOutcome["state"]) =>
    JSON.stringify(outcomes.filter((outcome) => outcome.state === state).map(fullTitle));
  const passed = outcomes.filter((outcome) => outcome.state === "pass");
  const failed = outcomes.filter((outcome) => outcome.state === "fail");
  const skipped = outcomes.filter((outcome) => outcome.state === "skip");
  if (failed.length) shortfalls.push(`has ${failed.length} failed cases ${titles("fail")}`);
  if (passed.length !== declaration.cases)
    shortfalls.push("expected " + declaration.cases + " passing cases, saw " + passed.length);
  if (declaration.titles.kind === "groups") {
    const missing = declaration.titles.prefixes.filter(
      (group) => !passed.some((outcome) => titleFor(group, outcome).startsWith(group + " ")),
    );
    if (missing.length) shortfalls.push("is missing passing groups " + JSON.stringify(missing));
  } else {
    const unmatched = [...passed];
    const missing = declaration.titles.names.filter((name) => {
      const index = unmatched.findIndex((outcome) => titleFor(name, outcome) === name);
      if (index === -1) return true;
      unmatched.splice(index, 1);
      return false;
    });
    if (missing.length) shortfalls.push("is missing passing cases " + JSON.stringify(missing));
    if (unmatched.length)
      shortfalls.push(
        "passed cases its declaration does not name " + JSON.stringify(unmatched.map(fullTitle)),
      );
  }
  if (declaration.skips === "none" && skipped.length)
    shortfalls.push(`skipped ${skipped.length} cases ${titles("skip")}`);
  return shortfalls;
}

export function runShortfalls(run: {
  suite: string;
  source: string;
  env: Record<string, string | undefined>;
  exitCode: number | null;
  junit: string | undefined;
}): string[] {
  let declaration: LiveDeclaration;
  try {
    declaration = declarationFor(run.source, run.env);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  if (run.exitCode !== 0) return ["exited with " + run.exitCode];
  if (run.junit === undefined) return ["wrote no junit report"];
  let outcomes: LiveOutcome[];
  try {
    outcomes = junitOutcomes(run.junit);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  const foreign = new Set(
    outcomes.map((outcome) => outcome.file).filter((file) => !sameFile(file, run.suite)),
  );
  if (foreign.size)
    return ["has cases of other files in its junit report " + JSON.stringify([...foreign])];
  return liveShortfalls(declaration, outcomes);
}

if (import.meta.main) {
  const [suite, report] = process.argv.slice(2);
  if (!suite || !report || process.argv.length !== 4) {
    console.error("Usage: bun tools/live/live-cases.ts <suite> <junit.xml>");
    process.exit(2);
  }
  const junit = Bun.file(report);
  const shortfalls = runShortfalls({
    suite,
    source: await Bun.file(suite).text(),
    env: process.env,
    exitCode: 0,
    junit: (await junit.exists()) ? await junit.text() : undefined,
  });
  for (const shortfall of shortfalls)
    console.error("Live suite failed: " + suite + " " + shortfall);
  if (shortfalls.length) process.exit(1);
  console.log("Verified the live cases of " + suite);
}
