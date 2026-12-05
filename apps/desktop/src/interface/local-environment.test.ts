import { afterEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  environmentLauncher,
  environmentStateDir,
  localStateDir,
  launchdArguments,
  readServiceRegistration,
  systemdArguments,
  type EnvironmentFolders,
} from "./local-environment";

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

const plist = (launcher: string, state: string) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n<key>Label</key><string>com.kraka.daemon</string>\n<key>KrakaRegistration</key><string>Kraka-x</string>\n<key>ProgramArguments</key><array>' +
  [launcher, "service", "start", "--state-dir", state]
    .map((each) => `<string>${each.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</string>`)
    .join("") +
  "</array>\n<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>\n</dict></plist>\n";

test("the launchd and systemd service definitions are read back to their arguments", () => {
  expect(launchdArguments(plist("/opt/k&k/bin/kraka", "/Users/a/<state>"))).toEqual([
    "/opt/k&k/bin/kraka",
    "service",
    "start",
    "--state-dir",
    "/Users/a/<state>",
  ]);
  expect(
    systemdArguments(
      '[Unit]\nDescription=Kraka-x\n[Service]\nExecStart="/opt/kraka/bin/kraka" "service" "start" "--state-dir" "/home/a/st \\"q\\" 100%% $$x"\nRestart=on-failure\n',
    ),
  ).toEqual(["/opt/kraka/bin/kraka", "service", "start", "--state-dir", '/home/a/st "q" 100% $x']);
  expect(systemdArguments("ExecStart=/bin/kraka service")).toBeNull();
  expect(launchdArguments("<plist/>")).toBeNull();
});

async function home(): Promise<EnvironmentFolders> {
  const dir = await mkdtemp(join(tmpdir(), "kraka-local-environment-"));
  made.push(dir);
  return { platform: "darwin", home: dir, env: {}, uid: process.getuid?.() };
}

test("the installed service registration supplies the default state directory and launcher", async () => {
  const folders = await home();
  expect(await environmentStateDir(folders)).toBeNull();
  const agents = join(folders.home, "Library", "LaunchAgents");
  await mkdir(agents, { recursive: true });
  const file = join(agents, "com.kraka.daemon.plist");
  await writeFile(file, plist("/opt/kraka/bin/kraka", "/srv/kraka-state"), { mode: 0o644 });
  expect(await readServiceRegistration(folders)).toEqual({
    launcher: "/opt/kraka/bin/kraka",
    stateDir: "/srv/kraka-state",
  });
  expect(await environmentStateDir(folders)).toBe("/srv/kraka-state");
  expect(await environmentLauncher(folders, () => Promise.reject(Error("none")))).toBe(
    "/opt/kraka/bin/kraka",
  );
  expect(await environmentLauncher(folders, async () => "/beside/app/kraka")).toBe(
    "/beside/app/kraka",
  );
  const chosen = { ...folders, env: { KRAKA_STATE_DIR: "/chosen", KRAKA_LAUNCHER: "/l/kraka" } };
  expect(await environmentStateDir(chosen)).toBe("/chosen");
  expect(await environmentLauncher(chosen, async () => "/beside/app/kraka")).toBe("/l/kraka");
  await chmod(file, 0o666);
  expect(await readServiceRegistration(folders)).toBeNull();
  await chmod(file, 0o644);
  expect(await readServiceRegistration({ ...folders, uid: (folders.uid ?? 0) + 1 })).toBeNull();
  await writeFile(file, plist("relative/kraka", "/srv/kraka-state"));
  expect(await readServiceRegistration(folders)).toBeNull();
});

test("without a chosen or registered environment the app uses a per-user default state directory", async () => {
  const home = await mkdtemp(join(tmpdir(), "kraka-default-state-"));
  made.push(home);
  const base = { home, uid: process.getuid?.() };
  expect(await localStateDir({ ...base, platform: "darwin", env: {} })).toBe(
    join(home, "Library", "Application Support", "Kraka", "environment"),
  );
  expect(await localStateDir({ ...base, platform: "linux", env: {} })).toBe(
    join(home, ".local", "state", "kraka", "environment"),
  );
  expect(
    await localStateDir({ ...base, platform: "linux", env: { XDG_STATE_HOME: "/x/state" } }),
  ).toBe(join("/x/state", "kraka", "environment"));
  expect(
    await localStateDir({ ...base, platform: "win32", env: { LOCALAPPDATA: "/x/local" } }),
  ).toBe(join("/x/local", "Kraka", "environment"));
  expect(
    await localStateDir({ ...base, platform: "linux", env: { KRAKA_STATE_DIR: "/x/chosen" } }),
  ).toBe("/x/chosen");
  expect(await localStateDir({ ...base, platform: "linux", env: {} })).toBe(
    join(home, ".local", "state", "kraka", "environment"),
  );
});
