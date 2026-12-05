import { spawn } from "node:child_process";

export interface SshTarget {
  readonly hostAlias: string;
  readonly user?: string | undefined;
  readonly port?: number | undefined;
}

export type SshInput = { readonly kind: "directory"; readonly path: string };

export interface SshResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export type SshFailure = "hostKey" | "hostKeyChanged" | "login" | "ssh";

export type SshCommand = (
  command: string,
  input: SshInput | null,
  timeoutMs: number,
) => Promise<SshResult>;

const stdoutLimit = 1_048_576;
const stderrLimit = 8_192;
const KEY_CHANGED = /REMOTE HOST IDENTIFICATION HAS CHANGED|REVOKED HOST KEY DETECTED/;
const KEY_UNKNOWN =
  /No \S+ host key is known for .+ and you have requested strict checking|Host key verification failed/;
const LOGIN_DENIED =
  /Permission denied \(|Too many authentication failures|Authentication failed|no more authentication methods/i;

export function sshTargetArguments(target: SshTarget): string[] {
  return [
    ...(target.user === undefined ? [] : ["-l", target.user]),
    ...(target.port === undefined ? [] : ["-p", String(target.port)]),
  ];
}

export function sshCommandArguments(
  target: SshTarget,
  command: string,
  configFile: string | null,
): string[] {
  return [
    ...(configFile === null ? [] : ["-F", configFile]),
    "-T",
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ConnectTimeout=20",
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ClearAllForwardings=yes",
    ...sshTargetArguments(target),
    "--",
    target.hostAlias,
    command,
  ];
}

export function sshFailureOf(result: SshResult): SshFailure | null {
  if (result.code !== 255 && result.code !== null) return null;
  if (KEY_CHANGED.test(result.stderr)) return "hostKeyChanged";
  if (KEY_UNKNOWN.test(result.stderr)) return "hostKey";
  if (LOGIN_DENIED.test(result.stderr)) return "login";
  return "ssh";
}

export function quoteShell(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

export function remoteScript(script: string, ...args: readonly string[]): string {
  return ["sh", "-c", quoteShell(script), "kraka-ssh", ...args.map(quoteShell)].join(" ");
}

function tail(text: string, limit: number): string {
  return text.length > limit ? text.slice(text.length - limit) : text;
}

export function systemSshCommand(target: SshTarget, configFile: string | null): SshCommand {
  return (command, input, timeoutMs) =>
    new Promise((resolve) => {
      const child = spawn("ssh", sshCommandArguments(target, command, configFile), {
        stdio: [input === null ? "ignore" : "pipe", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
      });
      const packer =
        input === null
          ? null
          : spawn("tar", ["-czf", "-", "-C", input.path, "."], {
              stdio: ["ignore", "pipe", "ignore"],
              shell: false,
              windowsHide: true,
              env: { ...process.env, COPYFILE_DISABLE: "1" },
            });
      if (packer !== null && child.stdin !== null) {
        packer.stdout?.pipe(child.stdin);
        child.stdin.on("error", () => undefined);
        packer.once("error", () => child.stdin?.destroy());
      }
      let stdout = "";
      let stderr = "";
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        if (stdout.length < stdoutLimit) stdout += chunk;
      });
      child.stderr?.on("data", (chunk: string) => {
        stderr = tail(stderr + chunk, stderrLimit);
      });
      let settled = false;
      const timer = setTimeout(() => {
        packer?.kill();
        child.kill();
      }, timeoutMs);
      const finish = (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        packer?.kill();
        resolve({ code, stdout: stdout.slice(0, stdoutLimit), stderr });
      };
      child.once("error", () => finish(null));
      child.once("close", (code) => finish(code));
    });
}
