import { createServer } from "node:net";
import { once } from "node:events";
import { mkdir, rm, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import * as v from "valibot";
import {
  BrowserProfileIdSchema,
  EnvironmentGenerationSchema,
  EnvironmentIdSchema,
  ExecutorInstanceIdSchema,
  AttemptIdSchema,
  ExecutorPrincipalSchema,
  PortServiceIdSchema,
  PreviewHostSchema,
  PrincipalIdSchema,
  ThreadIdSchema,
  type PortService,
  type PreviewTabSnapshot,
} from "@kraka/protocol";
import { writerStart } from "@kraka/environment";
import { DevelopmentPreviews, beginPreview } from "@kraka/environment";
import { PreviewHostManager } from "../packages/daemon/src/preview-host";
import { nativeBrowserSkipReason } from "./fixtures/browser-selection";

const hosts = new Set<PreviewHostManager>();
const args = process.argv.slice(2);
const fixtureManifest = v.strictObject({
  marker: v.literal("kraka-preview-fixture"),
  directory: v.string(),
  caseSet: v.picklist(["native", "routed"]),
});

if (import.meta.main) {
  const [action, ...options] = args;
  const directoryIndex = options.indexOf("--dir");
  const directory = directoryIndex >= 0 ? options[directoryIndex + 1] : undefined;
  if (!directory || directory.startsWith("-") || !directory.length)
    throw Error("Expected --dir DIR");
  await mkdir(directory, { recursive: true });
  const root = await realpath(directory);
  if (action === "clean") {
    await cleanPreviewCases(root);
  } else if (action === "run") {
    const setIndex = options.indexOf("--case-set");
    const caseSet = v.parse(v.picklist(["native", "routed"]), options[setIndex + 1]);
    if (caseSet === "routed") throw Error("Routed preview fixture networking is not implemented");
    const skipped = await nativeBrowserSkipReason();
    if (skipped && process.env.CI === "true") throw Error(skipped);
    const browserPath =
      process.env.KRAKA_BROWSER === "chromium"
        ? chromium.executablePath()
        : process.env.KRAKA_PREVIEW_CHROME;
    await writeFile(
      join(root, "preview-fixture.json"),
      JSON.stringify(
        v.parse(fixtureManifest, { marker: "kraka-preview-fixture", directory: root, caseSet }),
      ),
      { mode: 0o600 },
    );
    const child = Bun.spawn([process.execPath, "test", "tools/development-preview.live.test.ts"], {
      cwd: process.cwd(),
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
      env: {
        ...process.env,
        KRAKA_PREVIEW_CASES: caseSet,
        KRAKA_PREVIEW_CASE_DIR: root,
        ...(browserPath ? { KRAKA_PREVIEW_CHROME: browserPath } : {}),
      },
    });
    const result = await child.exited;
    await cleanPreviewCases(root);
    if (result !== 0) process.exitCode = result;
  } else throw Error("Expected run or clean");
}

export async function startPreviewCase({
  dir,
  actors,
  page,
  openUrl,
  servicePort,
  allowInitialLoadFailure = false,
}: {
  dir: string;
  actors: readonly ("executor" | "owner" | "viewOnly")[];
  page: (input: { url: URL; cookie: string | null }) => Response | Promise<Response>;
  openUrl?: string;
  servicePort?: number;
  allowInitialLoadFailure?: boolean;
}) {
  const directory = await realpath(dir);
  const pageState = new Map<string, number>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      pageState.set(url.pathname, (pageState.get(url.pathname) ?? 0) + 1);
      return page({ url, cookie: request.headers.get("cookie") });
    },
  });
  const hostKind = v.parse(PreviewHostSchema, { kind: "environmentBrowser" });
  const environmentId = v.parse(EnvironmentIdSchema, "preview-fixture-environment");
  const threadId = v.parse(ThreadIdSchema, crypto.randomUUID());
  const previews = new DevelopmentPreviews(
    environmentId,
    v.parse(EnvironmentGenerationSchema, crypto.randomUUID()),
  );
  const manager = new PreviewHostManager(
    directory,
    (host, generation, runtime, profileId) =>
      previews.registerHost(host, generation, runtime, profileId),
    (host, generation, profileId) => previews.removeHost(host, generation, profileId),
  );
  hosts.add(manager);
  const profile = {
    environmentId,
    host: hostKind,
    profileId: v.parse(BrowserProfileIdSchema, crypto.randomUUID()),
  };
  const runtime = manager.runtime(hostKind, profile.profileId);
  if (!runtime) throw Error("Preview host runtime is unsupported");
  const generation = previews.hostGeneration(hostKind, profile.profileId);
  if (!generation) throw Error("Preview host did not register its generation");
  const process = {
    pid: globalThis.process.pid,
    startedAt: await writerStart(globalThis.process.pid),
  };
  const boundPort = servicePort ?? server.port;
  if (!boundPort) throw Error("HTTP fixture failed to bind");
  const service: PortService = {
    environmentId,
    environmentGeneration: previews.environmentGeneration,
    serviceId: v.parse(PortServiceIdSchema, crypto.randomUUID()),
    port: boundPort,
    process,
    listeningAddress: { kind: "ipv4", address: "127.0.0.1" },
  };
  const executor = v.parse(ExecutorPrincipalSchema, {
    kind: "executor",
    id: v.parse(PrincipalIdSchema, crypto.randomUUID()),
    executorInstanceId: v.parse(ExecutorInstanceIdSchema, crypto.randomUUID()),
    threadId,
    attemptId: v.parse(AttemptIdSchema, crypto.randomUUID()),
  });
  const actor = {
    id: executor.id,
    executor,
    environmentId,
    allows: () => actors.includes("executor"),
  };
  const opened = beginPreview({
    previews,
    actor,
    thread: threadId,
    service,
    url: openUrl ?? `http://127.0.0.1:${service.port}/`,
    host: hostKind,
    profile,
    activeAttempt: {
      instanceId: executor.executorInstanceId,
      attemptId: executor.attemptId,
    },
    hostGeneration: generation,
  });
  if (opened.kind !== "opened") {
    await manager.close();
    server.stop(true);
    throw Error("Could not load the preview fixture page");
  }
  const initialNavigation = await opened.load(async () => service);
  if (
    !allowInitialLoadFailure &&
    previews.read(opened.snapshot.address)?.navigation.kind !== "success"
  ) {
    await manager.close();
    server.stop(true);
    throw Error("Preview fixture initial navigation failed");
  }
  let closed = false;
  return {
    actors: {
      executor: { kind: "executor" as const, principal: executor, canOperate: true },
      owner: { kind: "owner" as const, canOperate: actors.includes("owner") },
      viewOnly: { kind: "viewOnly" as const, canOperate: false },
    },
    service,
    threadId,
    tab: opened.snapshot,
    previews,
    pageState,
    profileId: profile.profileId,
    manager,
    runtime,
    async navigate(path: string) {
      const runtime = previews.host(
        hostKind,
        opened.snapshot.address.hostGeneration,
        profile.profileId,
      );
      if (!runtime) throw Error("Preview host disappeared");
      const current = previews.read(opened.snapshot.address);
      if (!current) throw Error("Preview tab disappeared");
      const { navigatePreview } = await import("@kraka/environment");
      return navigatePreview({
        previews,
        address: opened.snapshot.address,
        controlEpoch: current.control.epoch,
        requestedUrl: new URL(path, `http://127.0.0.1:${server.port}`).href,
        timeoutMs: 10_000,
        recheckService: async () => service,
      });
    },
    async resize(width: number, height: number) {
      const runtime = previews.host(
        hostKind,
        opened.snapshot.address.hostGeneration,
        profile.profileId,
      );
      if (!runtime) throw Error("Preview host disappeared");
      const viewport = await runtime.resize({
        address: opened.snapshot.address,
        viewport: { width, height },
      });
      return previews.change(opened.snapshot.address, (current) => ({
        ...current,
        viewport,
        stateVersion: previews.nextVersion(current.stateVersion),
      }));
    },
    snapshot(): PreviewTabSnapshot | null {
      return previews.read(opened.snapshot.address);
    },
    async close() {
      if (closed) return;
      closed = true;
      await previews.close(opened.snapshot.address);
      await manager.close();
      hosts.delete(manager);
      server.stop(true);
    },
  };
}

export async function startRawPreviewListener() {
  const sockets = new Set<import("node:net").Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Raw listener did not bind");
  let requests = 0;
  server.on("connection", () => requests++);
  return {
    port: address.port,
    requests: () => requests,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

export async function cleanPreviewCases(directory: string) {
  await Promise.all([...hosts].map((host) => host.close()));
  hosts.clear();
  const resolved = await realpath(directory).catch(() => null);
  if (!resolved) return;
  if (resolved === "/" || resolved === process.cwd() || resolved === tmpdir())
    throw Error("Refusing to clean a broad preview fixture directory");
  const manifest = await Bun.file(join(resolved, "preview-fixture.json"))
    .json()
    .catch(() => null);
  const verified = v.safeParse(fixtureManifest, manifest);
  if (!verified.success || verified.output.directory !== resolved)
    throw Error("Preview fixture manifest does not match the requested directory");
  await rm(resolved, { recursive: true, force: true });
}
