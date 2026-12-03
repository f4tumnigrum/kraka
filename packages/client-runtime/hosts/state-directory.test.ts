import { expect, test } from "bun:test";
import { stateDirectoryOf } from "./state-directory";

const defaultStateDirectory = (
  environment: Record<string, string>,
  platform: NodeJS.Platform,
  home: string,
) => stateDirectoryOf(undefined, environment, platform, home);

test("the state directory follows each platform's convention unless named", () => {
  expect(defaultStateDirectory({}, "darwin", "/Users/a")).toBe(
    "/Users/a/Library/Application Support/Kraka/environment",
  );
  expect(defaultStateDirectory({}, "linux", "/home/a")).toBe(
    "/home/a/.local/state/kraka/environment",
  );
  expect(defaultStateDirectory({ XDG_STATE_HOME: "/var/a" }, "linux", "/home/a")).toBe(
    "/var/a/kraka/environment",
  );
  expect(defaultStateDirectory({ XDG_STATE_HOME: "relative" }, "linux", "/home/a")).toBe(
    "/home/a/.local/state/kraka/environment",
  );
  expect(defaultStateDirectory({ KRAKA_STATE_DIR: "/srv/k" }, "darwin", "/Users/a")).toBe("/srv/k");
  expect(stateDirectoryOf("/flag", { KRAKA_STATE_DIR: "/srv/k" }, "linux", "/home/a")).toBe(
    "/flag",
  );
  expect(stateDirectoryOf(undefined, {}, "linux", "/home/a")).toBe(
    "/home/a/.local/state/kraka/environment",
  );
});
