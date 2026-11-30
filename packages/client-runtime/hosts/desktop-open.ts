import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import {
  DESKTOP_OPEN_LIMITS,
  DESKTOP_OPEN_PIPE_PREFIX,
  DESKTOP_OPEN_SOCKET,
  DesktopOpenResultSchema,
  type DesktopOpenRequest,
  type DesktopOpenResult,
} from "@kraka/protocol";
import * as v from "valibot";

export type DesktopOpenEndpoint =
  /** A socket file in a directory only this OS user can enter. */
  | { kind: "socket"; directory: string; path: string }
  /** A named pipe whose name carries the user's SID. */
  | { kind: "pipe"; path: string };

/** Windows only: the SID of the account this process runs as, from the system's own `whoami`. */
function currentUserSid() {
  const program = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "whoami.exe");
  const line = execFileSync(program, ["/user", "/fo", "csv", "/nh"], {
    encoding: "utf8",
    timeout: 10_000,
    windowsHide: true,
  });
  const sid = /"(S-1-[0-9-]+)"\s*$/.exec(line.trim())?.[1];
  if (!sid) throw Error("Could not read the current user's SID");
  return sid;
}

/**
 * The desktop host's per-user endpoint for `kraka open`. The command and the host derive it from
 * the same inputs. `KRAKA_DESKTOP_RUNTIME_DIR` selects a separate desktop profile on every platform.
 */
export function desktopOpenEndpoint(
  env: Record<string, string | undefined> = process.env,
): DesktopOpenEndpoint {
  const selected = env.KRAKA_DESKTOP_RUNTIME_DIR;
  if (process.platform === "win32") {
    // A pipe has no directory. A selected profile adds a digest of its directory to the name.
    const profile = selected
      ? "-" +
        createHash("sha256").update(resolve(selected).toLowerCase()).digest("hex").slice(0, 16)
      : "";
    return {
      kind: "pipe",
      path: "\\\\.\\pipe\\" + DESKTOP_OPEN_PIPE_PREFIX + currentUserSid() + profile,
    };
  }
  const runtime = env.XDG_RUNTIME_DIR;
  const directory = selected
    ? resolve(selected)
    : runtime && isAbsolute(runtime)
      ? join(runtime, "kraka-desktop")
      : join(homedir(), ".kraka-desktop");
  return { kind: "socket", directory, path: join(directory, DESKTOP_OPEN_SOCKET) };
}

/** One JSON value on one line. An oversized message is refused before any byte is written. */
export function encodeDesktopOpenMessage(value: unknown) {
  const bytes = Buffer.from(JSON.stringify(value) + "\n", "utf8");
  if (bytes.byteLength > DESKTOP_OPEN_LIMITS.maxMessageBytes)
    throw Error("Desktop open message exceeds 64 KiB");
  return bytes;
}

/**
 * Collect one line of at most 64 KiB from a connection. The result is the parsed JSON value,
 * `tooLarge` once the bound is passed without a terminator, or `closed` if the peer ended first.
 */
export function readDesktopOpenMessage(
  socket: Socket,
): Promise<{ kind: "message"; value: unknown } | { kind: "tooLarge" | "closed" | "invalid" }> {
  return new Promise((settle) => {
    const chunks: Buffer[] = [];
    let size = 0,
      done = false;
    const finish = (result: Awaited<ReturnType<typeof readDesktopOpenMessage>>) => {
      if (done) return;
      done = true;
      socket.off("data", data);
      socket.off("end", ended);
      socket.off("close", ended);
      socket.off("error", ended);
      settle(result);
    };
    const ended = () => finish({ kind: "closed" });
    function data(chunk: Buffer) {
      const end = chunk.indexOf(0x0a);
      const part = end < 0 ? chunk : chunk.subarray(0, end + 1);
      size += part.byteLength;
      if (size > DESKTOP_OPEN_LIMITS.maxMessageBytes) return finish({ kind: "tooLarge" });
      chunks.push(part);
      if (end < 0) return;
      // Exactly one message per connection: bytes after the terminator are not a second request.
      if (end + 1 !== chunk.byteLength) return finish({ kind: "invalid" });
      try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
        finish({ kind: "message", value: JSON.parse(text) });
      } catch {
        finish({ kind: "invalid" });
      }
    }
    socket.on("data", data);
    socket.once("end", ended);
    socket.once("close", ended);
    socket.once("error", ended);
  });
}

export type DesktopOpenOutcome =
  | { kind: "result"; result: DesktopOpenResult }
  /** No host listens for this user. Nothing was delivered. */
  | { kind: "hostUnavailable" }
  /** The request may have reached a host, and no reply with its request ID came back. */
  | { kind: "unconfirmed" };

/** The endpoint must be this user's own socket. Another owner is treated as no host. */
function trustedSocket(path: string) {
  try {
    const stat = lstatSync(path);
    return stat.isSocket() && stat.uid === process.geteuid?.();
  } catch {
    return false;
  }
}

/**
 * Send one request and wait for the reply that carries its ID. The request is written at most
 * once and the host is never started from here.
 */
export function submitDesktopOpen(
  request: DesktopOpenRequest,
  options: { endpoint?: DesktopOpenEndpoint; timeoutMs?: number } = {},
): Promise<DesktopOpenOutcome> {
  const bytes = encodeDesktopOpenMessage(request);
  const endpoint = options.endpoint ?? desktopOpenEndpoint();
  if (endpoint.kind === "socket" && !trustedSocket(endpoint.path))
    return Promise.resolve({ kind: "hostUnavailable" });
  return new Promise((settle) => {
    let connected = false,
      done = false;
    const socket = connect(endpoint.path);
    const finish = (outcome: DesktopOpenOutcome) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      settle(outcome);
    };
    const timer = setTimeout(
      () => finish({ kind: connected ? "unconfirmed" : "hostUnavailable" }),
      options.timeoutMs ?? DESKTOP_OPEN_LIMITS.replyTimeoutMs,
    );
    socket.once("error", () => finish({ kind: connected ? "unconfirmed" : "hostUnavailable" }));
    socket.once("connect", () => {
      connected = true;
      void readDesktopOpenMessage(socket).then((reply) => {
        if (reply.kind !== "message") return finish({ kind: "unconfirmed" });
        const parsed = v.safeParse(DesktopOpenResultSchema, reply.value);
        // A refusal of unreadable bytes has no ID. Any other reply must name this request.
        if (
          !parsed.success ||
          (parsed.output.requestId !== request.requestId &&
            !(parsed.output.kind === "refused" && parsed.output.requestId === null))
        )
          return finish({ kind: "unconfirmed" });
        finish({ kind: "result", result: parsed.output });
      });
      socket.write(bytes);
    });
  });
}
