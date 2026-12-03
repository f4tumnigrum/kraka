import { expect, test } from "bun:test";
import { completeFolder, matchTier, rankFolders } from "./folder-match";

const folder = (name: string, hidden = name.startsWith(".")) => ({ name, hidden });
const names = (list: readonly { readonly name: string }[]) => list.map((entry) => entry.name);

test("matches rank exact, then prefix, then word start, then substring", () => {
  const entries = [
    folder("my-code"),
    folder("codebase"),
    folder("code"),
    folder("barcode"),
    folder("MyCodeTools"),
    folder("docs"),
  ];
  expect(names(rankFolders(entries, "code"))).toEqual([
    "code",
    "codebase",
    "my-code",
    "MyCodeTools",
    "barcode",
  ]);
  expect(matchTier("Code", "code")).toBe(0);
  expect(matchTier("docs", "code")).toBeNull();
});

test("an empty segment lists every visible folder by name and hides dot folders", () => {
  const entries = [folder("zeta"), folder(".git"), folder("Alpha"), folder("beta")];
  expect(names(rankFolders(entries, ""))).toEqual(["Alpha", "beta", "zeta"]);
  expect(names(rankFolders(entries, "."))).toEqual([".git"]);
  expect(names(rankFolders(entries, ".g"))).toEqual([".git"]);
});

test("names compare in NFC so composed and decomposed accents match", () => {
  const decomposed = "Café";
  expect(names(rankFolders([folder(decomposed)], "Café"))).toEqual([decomposed]);
  expect(completeFolder([folder(decomposed)], "caf")).toEqual({
    kind: "enter",
    name: "Café",
  });
});

test("tab completes a single match and extends several to their shared start", () => {
  const entries = [folder("projects"), folder("prototypes"), folder("photos"), folder(".profile")];
  expect(completeFolder(entries, "pho")).toEqual({ kind: "enter", name: "photos" });
  expect(completeFolder(entries, "pr")).toEqual({ kind: "extend", text: "pro" });
  expect(completeFolder(entries, "pro")).toEqual({ kind: "none" });
  expect(completeFolder(entries, "x")).toEqual({ kind: "none" });
  expect(completeFolder(entries, ".p")).toEqual({ kind: "enter", name: ".profile" });
  expect(completeFolder([folder("Atlas"), folder("atlas-docs")], "at")).toEqual({
    kind: "extend",
    text: "Atlas",
  });
});
