import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  findUnreferencedKeys,
  keyShapes,
  messageKeys,
  tablePath,
  unreferencedKeys,
} from "./check-text-keys";

const table = [
  "export type MessageKey =",
  '  | "act.save"',
  '  | "err.git.invalidRef"',
  '  | "err.binding.executor_unavailable/disabled"',
  '  | "say.unused";',
  "",
  "export interface MessageArgs {",
  '  readonly "say.unused": "n";',
  "}",
  "",
  'export const table = { en: { "act.save": "Save" }, zh: { "act.save": "保存" } };',
].join("\n");

test("the keys are read from the MessageKey union only", () => {
  expect(messageKeys(table)).toEqual([
    "act.save",
    "err.git.invalidRef",
    "err.binding.executor_unavailable/disabled",
    "say.unused",
  ]);
}, 30000);

test("a key is referenced by its literal name or by a template with a key prefix", () => {
  const sources = [
    'say("act.save");',
    "return `err.git.${failure.reason}`;",
    'refusal("err.binding.executor_unavailable/disabled");',
    "const path = `${folder}/${name}`;",
    'const other = "say.unused.longer";',
  ];
  expect(unreferencedKeys(messageKeys(table), sources)).toEqual(["say.unused"]);
}, 30000);

test("templates without a key prefix name no key", () => {
  expect(keyShapes("`${a}.${b}` `${prefix}open` `plain`")).toEqual([]);
  expect(keyShapes("`enum.ForgeProblem.${barrier}`").map(String)).toEqual([
    "/^enum\\.ForgeProblem\\.[\\w./]*$/",
  ]);
}, 30000);

test("the repository check reads sources outside the table and node_modules", async () => {
  const root = await mkdtemp(join(tmpdir(), "text-keys-"));
  try {
    const write = async (path: string, text: string) => {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    };
    await write(tablePath, table);
    await write("apps/web/src/save.tsx", 'say("act.save"); say(`err.git.${reason}`);');
    await write("tools/live/link.test.ts", 'refusal("err.binding.executor_unavailable/disabled");');
    await write("apps/web/node_modules/pkg/index.ts", 'say("say.unused");');
    expect(await findUnreferencedKeys(root)).toEqual({
      keys: 4,
      files: 2,
      unreferenced: ["say.unused"],
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
