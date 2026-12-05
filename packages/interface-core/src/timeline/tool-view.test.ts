import { describe, expect, test } from "bun:test";
import { patchLines } from "./patch";
import type { ThreadTool, ToolDetail, ToolKind } from "./thread";
import {
  delegationTool,
  plainOutput,
  quietTool,
  readLines,
  searchResults,
  splitAddress,
  splitPath,
  toolLine,
  toolView,
  webSources,
} from "./tool-view";

function tool(
  kind: ToolKind,
  name: string,
  input: unknown,
  extra: Partial<ThreadTool> = {},
): ThreadTool {
  return {
    type: "tool",
    id: "t1",
    roundId: null,
    order: 1,
    at: 1,
    endedAt: 2,
    name,
    kind,
    subject: null,
    input: input === null ? null : JSON.stringify(input),
    output: null,
    status: "completed",
    exitCode: null,
    files: 0,
    facts: null,
    parentId: null,
    ...extra,
  };
}

function detail(
  input: unknown,
  output: string | null,
  extra: Partial<ToolDetail> = {},
): ToolDetail {
  return {
    input: JSON.stringify(input),
    output,
    truncated: false,
    exitCode: null,
    changes: [],
    streams: null,
    sources: null,
    ...extra,
  };
}

describe("paths and addresses", () => {
  test("splits a path into name and folder", () => {
    expect(splitPath("src/server/limiter.rs")).toEqual({
      name: "limiter.rs",
      folder: "src/server",
    });
    expect(splitPath("README.md")).toEqual({ name: "README.md", folder: "" });
    expect(splitPath("src/server/")).toEqual({ name: "server", folder: "src" });
  });

  test("splits an address into host and path", () => {
    expect(splitAddress("https://www.example.com/docs/a?b=1")).toEqual({
      host: "example.com",
      path: "/docs/a?b=1",
    });
    expect(splitAddress("https://example.com/")).toEqual({ host: "example.com", path: "" });
    expect(splitAddress("not an address")).toBeNull();
  });
});

describe("read output", () => {
  test("uses the numbers a numbered listing carries", () => {
    expect(readLines("    40→fn a() {\n    41→}\n", null)).toEqual([
      { number: 40, text: "fn a() {" },
      { number: 41, text: "}" },
    ]);
    expect(readLines("7\tlet a = 1;\n8\t", null)).toEqual([
      { number: 7, text: "let a = 1;" },
      { number: 8, text: "" },
    ]);
  });

  test("numbers plain text from the requested offset", () => {
    expect(readLines("a\nb", 12)).toEqual([
      { number: 12, text: "a" },
      { number: 13, text: "b" },
    ]);
    expect(readLines("a\n\nb", null).map((line) => line.number)).toEqual([1, 2, 3]);
  });

  test("drops a trailing reminder block", () => {
    expect(readLines("1→a\n\n<system-reminder>\nnote\n</system-reminder>\n", null)).toEqual([
      { number: 1, text: "a" },
    ]);
  });
});

describe("search output", () => {
  test("groups located lines by file and keeps context apart", () => {
    const found = searchResults(
      "src/a.rs-9-fn a() {\nsrc/a.rs:10:let rate = 1;\nsrc/a.rs-11-let burst = 2;\nsrc/b-2.rs:3:rate()\n--\n",
    );
    expect(found.paths).toEqual([]);
    expect(found.groups).toEqual([
      {
        path: "src/a.rs",
        hits: [
          { line: 9, text: "fn a() {", match: false },
          { line: 10, text: "let rate = 1;", match: true },
          { line: 11, text: "let burst = 2;", match: false },
        ],
      },
      { path: "src/b-2.rs", hits: [{ line: 3, text: "rate()", match: true }] },
    ]);
  });

  test("reads the heading layout", () => {
    const found = searchResults("src/a.rs\n10:let rate = 1;\n12-ctx\n\nsrc/b.rs\n3:rate()\n");
    expect(found.groups.map((group) => [group.path, group.hits.length])).toEqual([
      ["src/a.rs", 2],
      ["src/b.rs", 1],
    ]);
    expect(found.groups[0]?.hits[1]?.match).toBe(false);
  });

  test("lists files when nothing is located", () => {
    expect(searchResults("Found 2 files\nsrc/a.rs\nsrc/b.rs\n")).toEqual({
      groups: [],
      paths: ["src/a.rs", "src/b.rs"],
    });
    expect(searchResults("No files found")).toEqual({ groups: [], paths: [] });
  });
});

describe("web sources", () => {
  test("collects links, records and bare addresses once each", () => {
    const sources = webSources(
      [
        "See [Token buckets](https://example.com/blog/token-bucket).",
        '{"title":"Rate \\"limits\\"","url":"https://docs.example.org/limits"}',
        "Refill and burst",
        "https://www.example.net/refill",
        "https://example.com/blog/token-bucket",
      ].join("\n"),
    );
    expect(sources).toEqual([
      { url: "https://example.com/blog/token-bucket", title: "Token buckets", host: "example.com" },
      { url: "https://docs.example.org/limits", title: 'Rate "limits"', host: "docs.example.org" },
      { url: "https://www.example.net/refill", title: "Refill and burst", host: "example.net" },
    ]);
  });
});

describe("tool view", () => {
  test("unwraps content blocks", () => {
    expect(plainOutput('[{"type":"text","text":"a"},{"type":"text","text":"b"}]')).toBe("a\nb");
    expect(plainOutput("[not json")).toBe("[not json");
    expect(plainOutput(null)).toBeNull();
  });

  test("command keeps the full command, its note and separate streams", () => {
    const input = {
      command: "cargo test\n  --test limiter",
      description: "Run tests",
      run_in_background: true,
    };
    const view = toolView(
      tool("command", "Bash", input, { subject: "cargo test", exitCode: 101 }),
      detail(input, "all", { streams: { stdout: "out", stderr: "err" }, exitCode: 101 }),
    );
    expect(view).toMatchObject({
      kind: "command",
      command: "cargo test\n  --test limiter",
      note: "Run tests",
      background: true,
      output: "out",
      errors: "err",
      exitCode: 101,
    });
  });

  test("edit drafts a diff from the replaced text when no patch arrived", () => {
    const input = { file_path: "/repo/src/a.ts", old_string: "a\nb", new_string: "a\nc\nd" };
    const view = toolView(
      tool("edit", "Edit", input),
      detail(input, null, {
        changes: [
          {
            path: "src/a.ts",
            previousPath: null,
            change: "modified",
            added: 0,
            removed: 0,
            patch: "",
          },
        ],
      }),
    );
    expect(view.kind === "edit" ? view.files : []).toEqual([
      {
        path: "src/a.ts",
        previousPath: null,
        change: "modified",
        added: 3,
        removed: 2,
        patch: "@@ @@\n-a\n-b\n+a\n+c\n+d",
      },
    ]);
    expect(patchLines("@@ @@\n-a\n+b").slice(1)).toEqual([
      { kind: "removed", text: "a", old: null, new: null },
      { kind: "added", text: "b", old: null, new: null },
    ]);
  });

  test("edit prefers real patches, once per file, and drafts whole files", () => {
    const patch = "@@ -1,1 +1,1 @@\n-a\n+b";
    const file = {
      path: "a.ts",
      previousPath: null,
      change: "modified",
      added: 1,
      removed: 1,
      patch,
    } as const;
    const kept = toolView(tool("edit", "Edit", {}), detail({}, null, { changes: [file, file] }));
    expect(kept.kind === "edit" ? kept.files : []).toEqual([file]);
    const written = toolView(
      tool("edit", "Write", { file_path: "notes.md", content: "one\ntwo\n" }),
      null,
    );
    expect(written.kind === "edit" ? written.files : []).toMatchObject([
      { path: "notes.md", change: "added", added: 2, removed: 0 },
    ]);
    const many = toolView(
      tool("edit", "MultiEdit", {
        file_path: "a.ts",
        edits: [
          { old_string: "a", new_string: "b" },
          { old_string: "c", new_string: "" },
        ],
      }),
      null,
    );
    expect(many.kind === "edit" ? many.files[0]?.patch : "").toBe("@@ @@\n-a\n+b\n@@ @@\n-c");
  });

  test("read numbers lines and reports its range in the line", () => {
    const input = { file_path: "src/a.rs", offset: 40, limit: 3 };
    const seen = tool("read", "Read", input);
    expect(toolLine(seen)).toEqual({
      title: "a.rs",
      aside: "src",
      code: true,
      fact: { type: "range", first: 40, last: 42 },
    });
    const view = toolView(seen, detail(input, "x\ny\nz"));
    expect(view).toMatchObject({ kind: "read", path: "src/a.rs", hidden: 0 });
    expect(view.kind === "read" ? view.lines.map((line) => line.number) : []).toEqual([40, 41, 42]);
  });

  test("search counts matches and separates pattern from scope", () => {
    const input = { pattern: "refill", path: "src", output_mode: "content" };
    const view = toolView(
      tool("search", "Grep", input),
      detail(input, "src/a.rs:1:refill\nsrc/a.rs-2-x\nsrc/b.rs:9:refill"),
    );
    expect(view).toMatchObject({
      kind: "search",
      pattern: "refill",
      scope: "src",
      mode: "content",
      total: 2,
      hidden: 0,
    });
    expect(
      toolLine(tool("search", "Glob", { pattern: "**/*.rs" }, { output: "Found 12 files\na.rs" })),
    ).toEqual({ title: "**/*.rs", aside: null, code: true, fact: { type: "files", count: 12 } });
  });

  test("web search lists sources and fetch splits its address", () => {
    const search = toolView(
      tool("webSearch", "WebSearch", { query: "token bucket" }),
      detail({ query: "token bucket" }, "Token buckets\nhttps://example.com/a"),
    );
    expect(search).toMatchObject({ kind: "webSearch", query: "token bucket", text: null });
    expect(search.kind === "webSearch" ? search.sources.length : 0).toBe(1);
    const fetched = tool("fetch", "WebFetch", {
      url: "https://www.example.com/docs/a",
      prompt: "Why",
    });
    expect(toolLine(fetched)).toEqual({
      title: "example.com",
      aside: "/docs/a",
      code: false,
      fact: null,
    });
    expect(toolView(fetched, null)).toMatchObject({
      kind: "fetch",
      host: "example.com",
      prompt: "Why",
    });
  });

  test("agent, plan and other tools keep their own fields", () => {
    const agent = toolView(
      tool("agent", "Task", { description: "Audit", prompt: "Look", subagent_type: "Explore" }),
      detail(
        { description: "Audit", prompt: "Look", subagent_type: "Explore" },
        '[{"type":"text","text":"Done"}]',
      ),
    );
    expect(agent).toEqual({
      kind: "agent",
      title: "Audit",
      role: "Explore",
      prompt: "Look",
      report: "Done",
    });
    const todo = tool("plan", "TodoWrite", {
      todos: [
        { content: "a", status: "completed" },
        { content: "b", status: "in_progress" },
      ],
    });
    expect(quietTool(todo)).toBe(true);
    expect(quietTool(tool("plan", "ExitPlanMode", { plan: "# Plan" }))).toBe(false);
    expect(delegationTool(tool("other", "mcp__kraka__launchChildren", {}))).toBe(true);
    expect(delegationTool(tool("other", "mcp__kraka__readChild", {}, { status: "failed" }))).toBe(
      false,
    );
    expect(delegationTool(tool("other", "mcp__linear__create_issue", {}))).toBe(false);
    expect(toolLine(todo)).toEqual({
      title: "b",
      aside: null,
      code: false,
      fact: { type: "steps", done: 1, total: 2 },
    });
    expect(toolView(tool("plan", "ExitPlanMode", { plan: "# Plan" }), null)).toMatchObject({
      kind: "plan",
      document: "# Plan",
    });
    const other = tool("other", "mcp__linear__create_issue", { title: "Fix", labels: ["a"] });
    expect(toolLine(other)).toEqual({
      title: "linear · create_issue",
      aside: "Fix",
      code: false,
      fact: null,
    });
    expect(toolView(other, detail({ title: "Fix", labels: ["a"] }, '{"id":7}'))).toEqual({
      kind: "other",
      server: "linear",
      name: "create_issue",
      fields: [
        { key: "title", value: "Fix", plain: true },
        { key: "labels", value: '["a"]', plain: false },
      ],
      payload: { type: "json", text: '{\n  "id": 7\n}' },
    });
  });
});
