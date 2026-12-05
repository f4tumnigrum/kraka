import { expect, test } from "bun:test";
import { texts } from "@kraka/interface-core";
import { deviceFacts, deviceName } from "../src/features/devices/device-words";
import type { DeviceEntry } from "../src/platform/contract";

const base: DeviceEntry = {
  id: "laptop",
  name: "",
  platform: { system: "mac", app: "chrome" },
  self: false,
  owner: false,
  online: true,
  lastSeenAt: null,
  pairedAt: null,
  needsPairing: false,
};

test("a device row is named by its label, else by its browser and platform, and its facts never repeat the name", () => {
  for (const language of ["en", "zh"] as const) {
    const text = texts[language];
    const unnamed = deviceName(text, base);
    expect(unnamed).toBe(text.devices.label("Chrome", "Mac"));
    expect(deviceFacts(text, language, 0, base)).toBe(text.devices.online);
    const labelled = { ...base, name: "Studio laptop" };
    expect(deviceName(text, labelled)).toBe("Studio laptop");
    expect(deviceFacts(text, language, 0, labelled)).toBe(`Mac · ${text.devices.online}`);
  }
});
