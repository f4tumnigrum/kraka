import {
  type Countdown,
  type DevicePlatform,
  type Language,
  type Text,
  countdown,
  deviceNameParts,
} from "@kraka/interface-core";
import { timeLabel } from "../../shared/i18n/conversations";
import type { DeviceEntry } from "../../platform/contract";

export function deviceLabel(text: Text, platform: DevicePlatform): string {
  const { app, system } = deviceNameParts(platform);
  if (app !== null && system !== null) return text.devices.label(app, system);
  return system ?? app ?? text.devices.unnamed;
}

export function expiryWords(text: Text, now: number, until: number): string {
  const left: Countdown = countdown(now, until);
  switch (left.unit) {
    case "expired":
      return text.devices.expired;
    case "seconds":
      return text.devices.expiresSeconds(left.value);
    case "minutes":
      return text.devices.expiresMinutes(left.value);
  }
}

export function deviceName(text: Text, device: DeviceEntry): string {
  const label = device.name.trim();
  if (label !== "") return label;
  return device.platform === null ? text.devices.unnamed : deviceLabel(text, device.platform);
}

export function deviceFacts(
  text: Text,
  language: Language,
  now: number,
  device: DeviceEntry,
): string {
  const named = deviceName(text, device);
  const found = device.platform === null ? null : deviceNameParts(device.platform).system;
  const system = found === null || named.includes(found) ? null : found;
  const presence = device.needsPairing
    ? text.devices.pairAgain
    : device.online
      ? text.devices.online
      : device.lastSeenAt === null
        ? text.devices.neverSeen
        : text.devices.seen(timeLabel(text, language, now, device.lastSeenAt));
  return [system, device.self ? text.devices.thisDevice : null, presence]
    .filter((part) => part !== null)
    .join(" · ");
}
