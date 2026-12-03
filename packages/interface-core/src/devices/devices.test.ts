import { expect, test } from "bun:test";
import {
  cleanDeviceName,
  countdown,
  deviceNameParts,
  groupedCode,
  inviteLink,
  inviteOrigin,
  loopbackOrigin,
  platformOf,
  renewalDue,
  shortIdentity,
} from "./devices";

const agents = {
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  linux: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  desktop:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Kraka/0.1.0 Chrome/131.0.0.0 Electron/34.0.0 Safari/537.36",
};

test("device names come from the browser's own facts", () => {
  const name = (userAgent: string, touchPoints = 0) =>
    deviceNameParts(platformOf({ userAgent, platform: "", touchPoints }));
  expect(name(agents.iphone)).toEqual({ app: "Safari", system: "iPhone" });
  expect(name(agents.ipad, 5)).toEqual({ app: "Safari", system: "iPad" });
  expect(name(agents.ipad)).toEqual({ app: "Safari", system: "Mac" });
  expect(name(agents.android)).toEqual({ app: "Chrome", system: "Android" });
  expect(name(agents.windows)).toEqual({ app: "Edge", system: "Windows" });
  expect(name(agents.linux)).toEqual({ app: "Firefox", system: "Linux" });
  expect(name(agents.desktop)).toEqual({ app: null, system: "Mac" });
  expect(platformOf({ userAgent: "", platform: "Win32", touchPoints: 0 }).system).toBe("windows");
});

test("an invite link carries the identity and the invite in the fragment", () => {
  const link = inviteLink(
    "https://box.tail1234.ts.net/",
    { id: "env_1", publicKey: "pk+/=", keyVersion: 2 },
    "inv_1",
    "prj_1",
  );
  const url = new URL(link);
  expect(url.origin).toBe("https://box.tail1234.ts.net");
  const params = new URLSearchParams(url.hash.slice(1));
  expect(Object.fromEntries(params)).toEqual({
    environmentId: "env_1",
    publicKey: "pk+/=",
    keyVersion: "2",
    projectId: "prj_1",
    inviteId: "inv_1",
  });
  expect(
    inviteLink("http://127.0.0.1:4100", { id: "e", publicKey: "k", keyVersion: 1 }, "i", null),
  ).toBe("http://127.0.0.1:4100/#environmentId=e&publicKey=k&keyVersion=1&inviteId=i");
});

test("the invite origin prefers the tailnet, then a published network origin, then the page", () => {
  expect(inviteOrigin("http://127.0.0.1:4100", "https://box.ts.net")).toEqual({
    origin: "https://box.ts.net",
    kind: "tailnet",
  });
  expect(inviteOrigin("http://127.0.0.1:4100", null)).toEqual({
    origin: "http://127.0.0.1:4100",
    kind: "loopback",
  });
  expect(
    inviteOrigin("http://localhost:4100", null, [{ origin: "https://lan:4100", kind: "network" }])
      .kind,
  ).toBe("network");
  expect(loopbackOrigin("http://[::1]:3000")).toBe(true);
  expect(loopbackOrigin("https://example.com")).toBe(false);
  expect(loopbackOrigin("not a url")).toBe(false);
});

test("countdowns speak in minutes, then seconds, then expire", () => {
  expect(countdown(0, 600_000)).toEqual({ unit: "minutes", value: 10 });
  expect(countdown(0, 61_000)).toEqual({ unit: "minutes", value: 2 });
  expect(countdown(0, 59_001)).toEqual({ unit: "seconds", value: 60 });
  expect(countdown(0, 0)).toEqual({ unit: "expired" });
});

test("small device rules", () => {
  expect(renewalDue(0, null)).toBe(false);
  expect(renewalDue(0, 8 * 86_400_000)).toBe(false);
  expect(renewalDue(0, 6 * 86_400_000)).toBe(true);
  expect(shortIdentity("abcdefghijklmnopqrstuvwxyz")).toBe("abcdef…uvwxyz");
  expect(shortIdentity("short")).toBe("short");
  expect(groupedCode("123456")).toBe("123 456");
  expect(groupedCode("12 34")).toBe("1234");
  expect(cleanDeviceName("  Ada's   iPad ")).toBe("Ada's iPad");
  expect(cleanDeviceName("   ")).toBeNull();
  expect(cleanDeviceName("x".repeat(61))).toBeNull();
});
