import { expect, test } from "bun:test";
import {
  absolutePath,
  childOf,
  crumbsOf,
  expandHome,
  insideHome,
  lastSegmentOf,
  normalPath,
  parentOf,
  pathParts,
  separatorFor,
  shortPath,
  tildePath,
  typedPath,
} from "./host-path";

test("posix paths split, join and resolve dots", () => {
  expect(pathParts("/Users/ada//code/./kraka/../atlas", "/")).toEqual({
    root: "/",
    segments: ["Users", "ada", "code", "atlas"],
  });
  expect(normalPath("/", "/")).toBe("/");
  expect(normalPath("/a/b/", "/")).toBe("/a/b");
  expect(parentOf("/a/b", "/")).toBe("/a");
  expect(parentOf("/a", "/")).toBe("/");
  expect(parentOf("/", "/")).toBeNull();
  expect(childOf("/a", "b", "/")).toBe("/a/b");
  expect(childOf("/", "b", "/")).toBe("/b");
  expect(lastSegmentOf("/a/b", "/")).toBe("b");
  expect(lastSegmentOf("/", "/")).toBe("/");
  expect(pathParts("relative/path", "/")).toBeNull();
});

test("windows drive and share paths keep their root and accept both separators", () => {
  expect(pathParts("c:/Users\\ada/code", "\\")).toEqual({
    root: "C:\\",
    segments: ["Users", "ada", "code"],
  });
  expect(normalPath("C:", "\\")).toBe("C:\\");
  expect(childOf("C:\\Users", "ada", "\\")).toBe("C:\\Users\\ada");
  expect(parentOf("C:\\Users", "\\")).toBe("C:\\");
  expect(parentOf("C:\\", "\\")).toBeNull();
  expect(pathParts("\\\\server\\share\\team\\app", "\\")).toEqual({
    root: "\\\\server\\share\\",
    segments: ["team", "app"],
  });
  expect(separatorFor("D:\\x", "/")).toBe("\\");
  expect(separatorFor("/x", "\\")).toBe("/");
  expect(separatorFor("~", "\\")).toBe("\\");
  expect(absolutePath("C:\\")).toBe(true);
  expect(absolutePath("~/x")).toBe(false);
});

test("the home directory is written as ~ and expanded back", () => {
  expect(expandHome("~", "/Users/ada", "/")).toBe("/Users/ada");
  expect(expandHome("~/code", "/Users/ada/", "/")).toBe("/Users/ada/code");
  expect(expandHome("./code", "/Users/ada", "/")).toBe("/Users/ada/code");
  expect(expandHome("~\\code", "C:\\Users\\ada", "\\")).toBe("C:\\Users\\ada\\code");
  expect(expandHome("/srv", "/Users/ada", "/")).toBe("/srv");
  expect(tildePath("/Users/ada/code/atlas", "/Users/ada", "/")).toBe("~/code/atlas");
  expect(tildePath("/Users/ada", "/Users/ada", "/")).toBe("~");
  expect(tildePath("/Users/adam", "/Users/ada", "/")).toBe("/Users/adam");
  expect(tildePath("c:\\users\\ADA\\x", "C:\\Users\\ada", "\\")).toBe("~\\x");
  expect(insideHome("/srv", "/Users/ada", "/")).toBe(false);
});

test("a typed path splits into the listed directory and the segment being typed", () => {
  expect(typedPath("~/co", "/Users/ada", "/")).toEqual({
    directory: "/Users/ada",
    partial: "co",
  });
  expect(typedPath("~/code/", "/Users/ada", "/")).toEqual({
    directory: "/Users/ada/code",
    partial: "",
  });
  expect(typedPath("~", "/Users/ada", "/")).toEqual({ directory: "/Users/ada", partial: "" });
  expect(typedPath("/", "/Users/ada", "/")).toEqual({ directory: "/", partial: "" });
  expect(typedPath("/sr", "/Users/ada", "/")).toEqual({ directory: "/", partial: "sr" });
  expect(typedPath("/a/b/..", "/Users/ada", "/")).toEqual({ directory: "/a", partial: "" });
  expect(typedPath("C:\\Us", "C:\\Users\\ada", "\\")).toEqual({
    directory: "C:\\",
    partial: "Us",
  });
  expect(typedPath("code", "/Users/ada", "/")).toBeNull();
});

test("breadcrumbs start at ~ inside the home directory and at the root elsewhere", () => {
  expect(crumbsOf("/Users/ada/code/atlas", "/Users/ada", "/")).toEqual([
    { label: "~", path: "/Users/ada" },
    { label: "code", path: "/Users/ada/code" },
    { label: "atlas", path: "/Users/ada/code/atlas" },
  ]);
  expect(crumbsOf("/srv/app", "/Users/ada", "/")).toEqual([
    { label: "/", path: "/" },
    { label: "srv", path: "/srv" },
    { label: "app", path: "/srv/app" },
  ]);
  expect(crumbsOf("D:\\work", "C:\\Users\\ada", "\\")).toEqual([
    { label: "D:", path: "D:\\" },
    { label: "work", path: "D:\\work" },
  ]);
});

test("long paths are shortened in the middle and keep the last segment", () => {
  expect(shortPath("/a/b", 20)).toBe("/a/b");
  expect(shortPath("/Users/ada/code/clients/northwind/atlas", 24)).toBe("/Users/ada/code/…/atlas");
  expect(shortPath("/x/a-very-long-final-segment-name", 12)).toBe("…egment-name");
});
