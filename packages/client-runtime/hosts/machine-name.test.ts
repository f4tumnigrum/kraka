import { expect, test } from "bun:test";
import { findMachineLabel } from "./machine-name";

function sources(
  platform: NodeJS.Platform,
  answers: Partial<Record<string, string | null>>,
  name = "fallback-host",
) {
  const asked: string[] = [];
  return {
    asked,
    sources: {
      platform,
      run(command: string, args: readonly string[]) {
        const key = [command, ...args].join(" ");
        asked.push(key);
        return answers[key] ?? null;
      },
      read(file: string) {
        asked.push(file);
        return answers[file] ?? null;
      },
      hostname: () => name,
    },
  };
}

test("the machine label comes from the computer name, then the static host name, then the host name", () => {
  const mac = sources("darwin", { "scutil --get ComputerName": "Ada’s MacBook Pro\n" });
  expect(findMachineLabel(mac.sources)).toBe("Ada’s MacBook Pro");
  expect(mac.asked).toEqual(["scutil --get ComputerName"]);
  expect(findMachineLabel(sources("darwin", {}).sources)).toBe("fallback-host");

  const linux = sources("linux", { "hostnamectl --static": "  build-box \n" });
  expect(findMachineLabel(linux.sources)).toBe("build-box");
  const file = sources("linux", { "/etc/hostname": "workstation\nignored\n" });
  expect(findMachineLabel(file.sources)).toBe("workstation");
  expect(file.asked).toEqual(["hostnamectl --static", "/etc/hostname"]);
  expect(findMachineLabel(sources("win32", {}, "DESKTOP-1").sources)).toBe("DESKTOP-1");
}, 5_000);

test("the machine label never carries a path, control characters or more than 64 characters", () => {
  expect(
    findMachineLabel(sources("darwin", { "scutil --get ComputerName": "/Users/ada" }).sources),
  ).toBe("fallback-host");
  expect(
    findMachineLabel(sources("linux", { "hostnamectl --static": "C:\\Users\\ada" }).sources),
  ).toBe("fallback-host");
  expect(
    findMachineLabel(sources("darwin", { "scutil --get ComputerName": "Ada\u202eMac" }).sources),
  ).toBe("Ada Mac");
  expect(
    findMachineLabel(sources("darwin", { "scutil --get ComputerName": "x".repeat(80) }).sources),
  ).toBe("x".repeat(64));
  expect(findMachineLabel(sources("darwin", {}, " ").sources)).toBeNull();
  expect(findMachineLabel(sources("darwin", {}, "a/b").sources)).toBeNull();
}, 5_000);
