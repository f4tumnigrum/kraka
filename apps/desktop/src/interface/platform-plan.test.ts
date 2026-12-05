import { expect, test } from "bun:test";
import { deskDir } from "./desk";
import { readServiceRegistration } from "./local-environment";
import { desktopDeviceDirectory, sharedDeviceDirectory } from "./local-site";
import { ownerSocketSupported } from "./owner-bootstrap";
import {
  appUserModelId,
  focusesOnNoteClick,
  noteSettingsPage,
  permissionsChecked,
  trayLook,
  unregistrableDetail,
} from "./platform-plan";
import { afterLastWindow } from "./residency";

const platforms = ["darwin", "win32", "linux"] as const;

test("each platform gets an explicit plan for the tray, notifications and file permissions", () => {
  expect(platforms.map(trayLook)).toEqual([
    { template: true, level: 0, clickOpens: false },
    { template: false, level: 255, clickOpens: true },
    { template: false, level: 255, clickOpens: false },
  ]);
  expect(platforms.map(appUserModelId)).toEqual([null, "com.kraka.desktop", null]);
  expect(platforms.map(focusesOnNoteClick)).toEqual([true, false, false]);
  expect(platforms.map(noteSettingsPage)).toEqual([
    "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
    "ms-settings:notifications",
    null,
  ]);
  expect(platforms.map(permissionsChecked)).toEqual([true, false, true]);
  expect(platforms.map((platform) => afterLastWindow(platform, false))).toEqual([
    "dock",
    "quit",
    "quit",
  ]);
});

test("without an owner socket the app says what the person can do instead of waiting unpaired", () => {
  expect(platforms.map(ownerSocketSupported)).toEqual([true, false, true]);
  for (const platform of platforms) {
    const detail = unregistrableDetail(platform);
    if (ownerSocketSupported(platform)) expect(detail).toBeNull();
    else {
      expect(detail).toContain("kraka start --print-pairing");
      expect(detail).toContain("browser");
    }
  }
});

test("the desktop folder and device folder follow each platform's conventions", () => {
  const folders = { appData: "/u/a/Library/Application Support", localAppData: undefined };
  expect(deskDir({ ...folders, platform: "darwin", home: "/u/a" }, true)).toBe(
    "/u/a/Library/Application Support/kraka-desktop",
  );
  expect(deskDir({ ...folders, platform: "linux", appData: "/h/.config", home: "/h" }, false)).toBe(
    "/h/.config/kraka-desktop-dev",
  );
  expect(
    deskDir(
      {
        platform: "win32",
        appData: "C:\\U\\a\\Roaming",
        localAppData: "C:\\U\\a\\Local",
        home: "C:\\U\\a",
      },
      true,
    ),
  ).toBe("C:\\U\\a\\Local\\kraka-desktop");
  expect(
    deskDir({ platform: "win32", appData: "x", localAppData: "", home: "C:\\U\\a" }, true),
  ).toBe("C:\\U\\a\\AppData\\Local\\kraka-desktop");
  expect(desktopDeviceDirectory({}, "/h", "/d", true)).toBe("/d/device");
  expect(desktopDeviceDirectory({}, "/h", "/d", false)).toBe("/h/.kraka-client");
  expect(desktopDeviceDirectory({ KRAKA_DESKTOP_DEVICE_DIR: "/x" }, "/h", "/d", true)).toBe("/x");
  expect(sharedDeviceDirectory({ KRAKA_CLIENT_DIR: "/c" }, "/h")).toBe("/c");
});

test("Windows has no per-user service definition to read, so the default state directory is used", async () => {
  expect(
    await readServiceRegistration({
      platform: "win32",
      home: "C:\\nowhere",
      env: {},
      uid: undefined,
    }),
  ).toBeNull();
});
