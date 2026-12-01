// The code of this directory treats a family by the traits it declares. A family's name written
// as a string here is a branch on who the family is, which is what the traits replaced.
import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ADAPTER_FAMILIES } from "@kraka/protocol";

/** Files whose whole job is one family, with the reason. */
const exempt: Readonly<Record<string, string>> = {
  "durable-replay.ts": "The dispatch path of the replay adapter. It binds that one adapter.",
};

const transpiler = new Bun.Transpiler({ loader: "ts" });
const families: readonly string[] = ADAPTER_FAMILIES;
/**
 * The family names a source file holds as string values. The file is transpiled first, which
 * drops types and comments: a type argument such as ProviderAdapter<"replay", H> and a name in a
 * comment are not values and do not count.
 */
function familyNames(source: string) {
  const code = transpiler.transformSync(source);
  return [...code.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1/g)]
    .map((match) => match[2] ?? "")
    .filter((text) => families.includes(text));
}

test("the scan finds a family name used as a value and nothing else", () => {
  expect(familyNames('export const hit = (f: string) => f === "acp" || f === `opencode`;')).toEqual(
    ["acp", "opencode"],
  );
  expect(
    familyNames(
      '// "codex" in a comment\nexport const typed = (a: Array<"replay">, b: "pi" | null) => [a, b, "other"];',
    ),
  ).toEqual([]);
});

test("no file of executor/ names a family in a string", async () => {
  const found: string[] = [];
  const exempted: string[] = [];
  for (const file of readdirSync(import.meta.dir).sort()) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    const names = familyNames(await Bun.file(join(import.meta.dir, file)).text());
    if (file in exempt) {
      // An exemption that no longer exempts anything is removed.
      if (names.length) exempted.push(file);
    } else found.push(...names.map((name) => `${file}: "${name}"`));
  }
  expect(found).toEqual([]);
  expect(exempted).toEqual(Object.keys(exempt));
});
