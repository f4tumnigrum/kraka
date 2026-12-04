import { serviceCommand } from "./service";
import { desktopStart } from "./desktop-start";
import { run as terminal } from "./terminal";
import { worktreeWorkerCommand, runWorktreeWorker } from "@kraka/environment";
import { acpToolRelayCommand, runAcpToolRelay } from "@kraka/adapter-acp";
import { claudeHistoryCommand, runClaudeHistoryWorker } from "@kraka/adapter-claude-code";
import { accessCli } from "../connection/access";
import {
  openDirectoryCli,
  threadListCli,
  threadsFindCli,
  threadsHistoryCli,
  threadsListCli,
  threadsLocateCli,
  threadsOpenCli,
  threadsRelatedCli,
  threadsRestoreCli,
  threadsSearchCli,
} from "@kraka/cli-client";
import { run as daemon } from "./daemon";
import { run as device } from "./device";
import { run as ensure } from "./ensure";
import { run as executor } from "./executor";
import { run as identity } from "./identity";
import { run as instance } from "./instance";
import { run as replay } from "./replay";
import { run as start } from "./start";
import { run as follow } from "./thread-follow";

const commands: [string, (args: string[]) => Promise<unknown>][] = [
  [acpToolRelayCommand, () => runAcpToolRelay()],
  [claudeHistoryCommand, (args) => runClaudeHistoryWorker(args[0])],
  [worktreeWorkerCommand, (args) => runWorktreeWorker(args[0])],
  ["access", accessCli],
  ["daemon", daemon],
  ["desktop-start", desktopStart],
  ["device approve", device("approve")],
  ["device invite", device("invite")],
  ["device pending", device("pending")],
  ["device list", device("list")],
  ["device rename", device("rename")],
  ["device revoke", device("revoke")],
  ["ensure", ensure],
  ["executor add", executor("add")],
  ["executor list", executor("list")],
  ["executor recheck", executor("recheck")],
  ["executor forget", executor("forget")],
  ["executor set", executor("set")],
  ["identity", identity],
  ["instance", instance],
  ["open", openDirectoryCli],
  ["replay", replay],
  ["service install", serviceCommand("install")],
  ["service repair", serviceCommand("repair")],
  ["service start", serviceCommand("start")],
  ["service status", serviceCommand("status")],
  ["service worker", serviceCommand("worker")],
  ["start", start],
  ["terminal attach", terminal("attach")],
  ["terminal control", terminal("control")],
  ["terminal detach", terminal("detach")],
  ["terminal list", terminal("list")],
  ["terminal open", terminal("open")],
  ["terminal resize", terminal("resize")],
  ["terminal write", terminal("write")],
  ["threads find", threadsFindCli],
  ["threads history", threadsHistoryCli],
  ["threads list", threadsListCli],
  ["threads locate", threadsLocateCli],
  ["threads open", threadsOpenCli],
  ["threads related", threadsRelatedCli],
  ["threads restore", threadsRestoreCli],
  ["threads search", threadsSearchCli],
  ["thread follow", follow],
  ["thread list", threadListCli],
];

export async function runCommand(argv: string[]) {
  for (const [name, run] of commands) {
    const words = name.split(" ");
    if (words.every((word, i) => argv[i] === word)) return run(argv.slice(words.length));
  }
  throw new Error(
    "Unknown command, expected start, ensure, device, identity, access, daemon or replay",
  );
}
