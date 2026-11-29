import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { link, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { ManagerRecord } from "@kraka/environment";

export type ServiceSpec = { root: string; stateDirectory: string; launcher: string };
export const marker = (s: ServiceSpec) =>
  "Kraka-" +
  createHash("sha256")
    .update(JSON.stringify([s.root, s.stateDirectory]))
    .digest("hex");
export function nativeCommand(argv: string[], allowFailure = false) {
  const result = Bun.spawnSync(argv, {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, LC_ALL: "C" },
  });
  if (result.exitCode !== 0 && !allowFailure)
    throw Error(argv[0] + " service operation failed (" + result.exitCode + ")");
  return {
    code: result.exitCode,
    text: result.stdout.toString().trim(),
    error: result.stderr.toString().trim(),
  };
}
function processExited(pid: number) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") return true;
    throw Error("Could not confirm that the previous launchd service process exited.");
  }
}
export const invalidPath = (s: string) =>
  Array.from(s).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
const escapeXML = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const systemdArg = (s: string) =>
  '"' +
  s.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%").replaceAll("$", "$$") +
  '"';
export function unixService(spec: ServiceSpec) {
  const mac = process.platform === "darwin";
  const label = mac ? "com.kraka.daemon" : "kraka.service";
  const domain = "gui/" + process.getuid?.();
  const job = domain + "/" + label;
  const file = mac
    ? join(homedir(), "Library", "LaunchAgents", label + ".plist")
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd", "user", label);
  const id = marker(spec);
  const args = [spec.launcher, "service", "start", "--state-dir", spec.stateDirectory];
  if (args.some(invalidPath)) throw Error("Invalid service path");
  const definition = mac
    ? '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n<key>Label</key><string>' +
      label +
      "</string>\n<key>KrakaRegistration</key><string>" +
      id +
      "</string>\n<key>ProgramArguments</key><array>" +
      args.map((a) => "<string>" + escapeXML(a) + "</string>").join("") +
      "</array>\n<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>\n</dict></plist>\n"
    : "[Unit]\nDescription=" +
      id +
      "\n[Service]\nExecStart=" +
      args.map(systemdArg).join(" ") +
      "\nRestart=on-failure\n[Install]\nWantedBy=default.target\n";
  const ctl = (...args: string[]) => nativeCommand(["systemctl", "--user", ...args]);
  function registration() {
    if (mac) {
      const r = nativeCommand(["launchctl", "print", job], true);
      if (r.code && !/could not find service|service could not be found/i.test(r.text + r.error))
        throw Error("launchd user domain unavailable");
      return {
        present: !r.code,
        path: r.text.match(/^\s*path = (.+)$/m)?.[1],
        pid: Number(r.text.match(/^\s*pid = (\d+)/m)?.[1]) || null,
        stale: false,
      };
    }
    const r = nativeCommand(
      [
        "systemctl",
        "--user",
        "show",
        label,
        "-p",
        "FragmentPath",
        "-p",
        "MainPID",
        "-p",
        "LoadState",
        "-p",
        "NeedDaemonReload",
        "-p",
        "DropInPaths",
      ],
      true,
    );
    const props = Object.fromEntries(
      r.text.split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
    if (!props.LoadState || (r.code && props.LoadState !== "not-found"))
      throw Error("systemd user bus unavailable");
    return {
      present: props.LoadState !== "not-found",
      path: props.FragmentPath,
      pid: Number(props.MainPID) || null,
      stale: props.NeedDaemonReload === "yes",
      overridden: !!props.DropInPaths,
    };
  }
  function loadAgent() {
    const result = nativeCommand(["launchctl", "bootstrap", domain, file], true);
    if (result.code !== 0)
      throw Error(
        "launchd could not load com.kraka.daemon from its LaunchAgents file. Check the installed launcher and the signed-in user's launchd session, then retry service install.",
      );
  }
  async function unloadAgent() {
    const previous = registration();
    if (!previous.present) return;
    if (previous.path !== file) throw Error("serviceConflict");
    const result = nativeCommand(["launchctl", "bootout", job], true);
    const deadline = performance.now() + 30_000;
    for (;;) {
      const current = registration();
      if (current.present && current.path !== file) throw Error("serviceConflict");
      if (!current.present && (!previous.pid || processExited(previous.pid))) return;
      if (result.code !== 0 && result.code !== 5)
        throw Error(
          "launchd could not unload com.kraka.daemon. Check the signed-in user's launchd session before retrying.",
        );
      if (performance.now() >= deadline)
        throw Error(
          "launchd has not finished unloading com.kraka.daemon. Retry after the previous service exits.",
        );
      await Bun.sleep(50);
    }
  }
  async function inspect(): Promise<ManagerRecord> {
    const manager = registration();
    if (
      manager.present &&
      (manager.path !== file || ("overridden" in manager && manager.overridden))
    )
      return { kind: "foreign" };
    const stat = await lstat(file).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (!stat) return { kind: manager.present ? "foreign" : "absent" };
    if (!stat.isFile() || stat.uid !== process.getuid?.()) return { kind: "foreign" };
    const raw = await readFile(file, "utf8");
    if (
      !(mac
        ? raw.includes("<key>KrakaRegistration</key><string>" + id + "</string>") &&
          raw.includes("<key>Label</key><string>" + label + "</string>")
        : raw.split("\n").includes("Description=" + id))
    )
      return { kind: "foreign" };
    return {
      kind: "owned",
      valid: raw === definition && !manager.stale,
      process: manager.pid ?? (manager.present ? "stopped" : "installed"),
    };
  }
  async function write(repair: boolean) {
    await mkdir(dirname(file), { recursive: true });
    const temp = file + "." + crypto.randomUUID();
    try {
      await writeFile(temp, definition, { flag: "wx", mode: 0o600 });
      const r = await inspect();
      if (repair ? r.kind !== "owned" : r.kind !== "absent") throw Error("serviceConflict");
      if (repair && mac) await unloadAgent();
      if (repair) await rename(temp, file);
      else await link(temp, file);
      if (mac) loadAgent();
      else {
        ctl("daemon-reload");
        ctl("enable", label);
      }
    } finally {
      await rm(temp, { force: true });
    }
  }
  return {
    inspect,
    install: () => write(false),
    repair: () => write(true),
    async start(restart: boolean) {
      if (mac) {
        if (!registration().present) loadAgent();
        else if (
          nativeCommand(["launchctl", "kickstart", ...(restart ? ["-k"] : []), job], true).code !==
          0
        )
          throw Error(
            "launchd could not start com.kraka.daemon. Check the service registration with service status.",
          );
      } else ctl(restart ? "restart" : "start", label);
    },
    async remove() {
      const record = await inspect();
      if (record.kind === "absent") return;
      if (record.kind !== "owned") throw Error("serviceConflict");
      if (mac) {
        await unloadAgent();
      } else ctl("disable", "--now", label);
      await rm(file);
      if (!mac) ctl("daemon-reload");
    },
    async damage() {
      if ((await inspect()).kind !== "owned") throw Error("serviceConflict");
      await writeFile(
        file,
        definition.replace(
          mac ? escapeXML(spec.launcher) : systemdArg(spec.launcher),
          mac ? "/missing/kraka" : '"/missing/kraka"',
        ),
      );
    },
  };
}
