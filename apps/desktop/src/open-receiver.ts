import { realpathSync, statSync } from "node:fs";
import { chmod, lstat, mkdir, unlink } from "node:fs/promises";
import { connect, createServer, type Server, type Socket } from "node:net";
import { isAbsolute, relative } from "node:path";
import {
  DESKTOP_OPEN_LIMITS,
  DesktopOpenRequestSchema,
  type DesktopOpenRefusal,
  type DesktopOpenRequest,
  type DesktopOpenRequestId,
  type DesktopOpenResult,
  type EnvironmentId,
  type ProjectId,
} from "@kraka/protocol";
import {
  encodeDesktopOpenMessage,
  readDesktopOpenMessage,
  type DesktopOpenEndpoint,
} from "@kraka/client-runtime/desktop-open";
import * as v from "valibot";

export type OpenProject = {
  id: ProjectId;
  environmentId: EnvironmentId;
  root?: { realPath: string } | undefined;
};
export type ProjectOpened = {
  requestId: DesktopOpenRequestId;
  environmentId: EnvironmentId;
  projectId: ProjectId;
  root: string;
};

function physical(directory: string) {
  try {
    const path = realpathSync.native(directory);
    return statSync(path).isDirectory() ? path : null;
  } catch {
    return null;
  }
}

export function matchOpenProject(
  directory: string,
  projects: readonly OpenProject[],
):
  | { kind: "matched"; project: OpenProject; root: string }
  | { kind: "unregistered" | "ambiguous" } {
  const exact: OpenProject[] = [],
    above: OpenProject[] = [];
  for (const project of projects) {
    const root = project.root?.realPath;
    if (!root) continue;
    if (root === directory) exact.push(project);
    else {
      const inside = relative(root, directory);
      if (inside && !inside.startsWith("..") && !isAbsolute(inside)) above.push(project);
    }
  }
  const candidates = exact.length ? exact : above;
  const [project] = candidates;
  if (!project?.root) return { kind: "unregistered" };
  if (candidates.length > 1) return { kind: "ambiguous" };
  return { kind: "matched", project, root: project.root.realPath };
}

const remembered = 256;

export function desktopOpenReceiver(host: {
  projects(): Promise<readonly OpenProject[] | null>;
  accept(opened: ProjectOpened): Promise<void>;
}) {
  const requests = new Map<
    DesktopOpenRequestId,
    { directory: string; outcome: Promise<DesktopOpenResult> }
  >();
  async function open(request: DesktopOpenRequest): Promise<DesktopOpenResult> {
    const { requestId } = request;
    const refused = (reason: DesktopOpenRefusal): DesktopOpenResult => ({
      kind: "refused",
      requestId,
      reason,
    });
    const directory = physical(request.directory);
    if (!directory) return refused("notDirectory");
    let projects: readonly OpenProject[] | null;
    try {
      projects = await host.projects();
    } catch {
      projects = null;
    }
    if (!projects) return refused("environmentUnavailable");
    const match = matchOpenProject(directory, projects);
    if (match.kind !== "matched") return refused(match.kind);
    const { id: projectId, environmentId } = match.project;
    try {
      await host.accept({ requestId, environmentId, projectId, root: match.root });
    } catch {
      return refused("windowUnavailable");
    }
    return { kind: "opened", requestId, environmentId, projectId };
  }
  return {
    handle(raw: unknown): Promise<DesktopOpenResult> {
      const parsed = v.safeParse(DesktopOpenRequestSchema, raw);
      if (!parsed.success) {
        const id = v.safeParse(
          v.object({ requestId: DesktopOpenRequestSchema.entries.requestId }),
          raw,
        );
        return Promise.resolve({
          kind: "refused",
          requestId: id.success ? id.output.requestId : null,
          reason: "invalidRequest",
        });
      }
      const request = parsed.output;
      const known = requests.get(request.requestId);
      if (known)
        return known.directory === request.directory
          ? known.outcome
          : Promise.resolve({
              kind: "refused",
              requestId: request.requestId,
              reason: "requestIdConflict",
            });
      const outcome = open(request);
      requests.set(request.requestId, { directory: request.directory, outcome });
      if (requests.size > remembered) {
        const [oldest] = requests.keys();
        if (oldest) requests.delete(oldest);
      }
      return outcome;
    },
  };
}

function serve(socket: Socket, handle: (raw: unknown) => Promise<DesktopOpenResult>) {
  socket.on("error", () => socket.destroy());
  socket.setTimeout(DESKTOP_OPEN_LIMITS.replyTimeoutMs, () => socket.destroy());
  void readDesktopOpenMessage(socket).then(async (message) => {
    if (message.kind === "closed") return socket.destroy();
    const result =
      message.kind === "message"
        ? await handle(message.value)
        : ({ kind: "refused", requestId: null, reason: "invalidRequest" } as const);
    socket.setTimeout(0);
    if (socket.destroyed) return;
    socket.end(encodeDesktopOpenMessage(result));
    socket.resume();
    socket.setTimeout(DESKTOP_OPEN_LIMITS.replyTimeoutMs, () => socket.destroy());
  });
}

function answered(path: string) {
  return new Promise<boolean>((resolve) => {
    const probe = connect(path);
    probe.once("connect", () => {
      probe.destroy();
      resolve(true);
    });
    probe.once("error", () => resolve(false));
  });
}

export async function listenDesktopOpen(
  endpoint: DesktopOpenEndpoint,
  handle: (raw: unknown) => Promise<DesktopOpenResult>,
) {
  if (endpoint.kind === "socket") {
    await mkdir(endpoint.directory, { recursive: true, mode: 0o700 });
    const directory = await lstat(endpoint.directory);
    if (
      !directory.isDirectory() ||
      directory.uid !== process.geteuid?.() ||
      (directory.mode & 0o077) !== 0
    )
      throw Error("Desktop runtime directory must belong to this OS user with mode 0700");
    const old = await lstat(endpoint.path).catch(() => null);
    if (old) {
      if (!old.isSocket() || old.uid !== process.geteuid?.() || (await answered(endpoint.path)))
        throw Error("Desktop open endpoint is in use");
      await unlink(endpoint.path);
    }
  }
  const server: Server = createServer({ allowHalfOpen: true }, (socket) => serve(socket, handle));
  const sockets = new Set<Socket>();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(endpoint.path, () => {
      server.off("error", reject);
      resolve();
    });
  });
  if (endpoint.kind === "socket") await chmod(endpoint.path, 0o600);
  let closing: Promise<void> | undefined;
  return {
    close() {
      closing ??= new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      });
      return closing;
    },
  };
}
