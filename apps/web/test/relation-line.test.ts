import { expect, test } from "bun:test";
import { emptyCatalog, texts } from "@kraka/interface-core";
import { relationLine } from "../src/features/projects/relation-line";

test("the relations of an added project read as one line naming the other projects", () => {
  const catalog = {
    ...emptyCatalog,
    projects: [
      { id: "p-home", name: "Home base", root: "/Users/ada", repository: false, scratch: false },
    ],
  };
  expect(relationLine(texts.en, catalog, [])).toBeNull();
  expect(
    relationLine(texts.en, catalog, [
      { kind: "contains", projectId: "p-docs", path: "/Users/ada/rocket/docs" },
      { kind: "inside", projectId: "p-home", path: "/Users/ada" },
      { kind: "contains", projectId: "p-site", path: "C:\\\\work\\\\site" },
    ]),
  ).toBe("Inside the project Home base · Contains the project docs, site");
  expect(
    relationLine(texts.zh, catalog, [{ kind: "inside", projectId: "p-home", path: "/Users/ada" }]),
  ).toBe("位于项目 Home base 之内");
});
