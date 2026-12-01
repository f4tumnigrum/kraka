import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { chromium } from "playwright";
import * as v from "valibot";
import {
  PortObservationResultSchema,
  type PortObservation,
  type PreviewTabSnapshot,
} from "@kraka/protocol";
import { accepted } from "../../fixtures/common/writer-fixture";
import {
  previewBuild,
  startPreviewSite,
  type PreviewDevice,
  type PreviewSite,
} from "../../fixtures/preview/preview-site";

const composeFile = "tools/fixtures/browser/browser-network.compose.yml";
const fixtureManifest = v.strictObject({
  marker: v.literal("kraka-preview-fixture"),
  directory: v.string(),
  caseSet: v.picklist(["native", "routed"]),
  /** The Compose project of a routed run. Cleaning removes exactly this project. */
  runId: v.optional(v.string()),
  versions: v.optional(v.record(v.string(), v.string())),
});
const sites = new Set<PreviewSite>();
let binary: Promise<string> | undefined;
let binaryRoot: string | undefined;

/** One compiled fixture program serves every case of a run. */
function previewBinary() {
  binary ??= (async () => {
    binaryRoot = await mkdtemp(join(tmpdir(), "kraka-preview-bin-"));
    return previewBuild(binaryRoot);
  })();
  return binary;
}

function listed(receipt: import("@kraka/protocol").CommandReceipt) {
  const result = accepted(receipt, "portObservations").result;
  if (result.kind !== "available") throw Error("Listener discovery is unavailable");
  return result.observations;
}

/** The observation for one port, as the asking principal is allowed to read it. */
export function observationOf(
  receipt: import("@kraka/protocol").CommandReceipt,
  port: number,
): PortObservation {
  const found = listed(receipt).filter((item) => item.port === port);
  if (found.length !== 1) throw Error(`Expected one listener on ${port}, found ${found.length}`);
  return found[0]!;
}

/**
 * Start one case on a fresh installed environment.
 * `page.marker` names the service the terminal's startup command starts.
 * Unless `page.open` is false the executor opens that service and the returned tab has loaded.
 */
export async function startPreviewCase({
  dir,
  actors,
  page,
  daemon,
}: {
  dir: string;
  actors: readonly ("executor" | "owner" | "viewOnly" | "operator")[];
  page: { marker: string; path?: string; open?: boolean; service?: boolean };
  daemon?: Parameters<typeof startPreviewSite>[0]["daemon"];
}) {
  const directory = await realpath(dir);
  const site = await startPreviewSite({
    dir: directory,
    bin: await previewBinary(),
    ...(daemon ? { daemon } : {}),
  });
  sites.add(site);
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    sites.delete(site);
    await site.close();
  }
  try {
    // The owner also serves as the case's own witness of tab states.
    const owner = await site.open("owner");
    const viewOnly = actors.includes("viewOnly") ? await site.open("viewOnly") : null;
    const operator = actors.includes("operator") ? await site.open("operator") : null;
    const service = page.service === false ? null : await site.startService(page.marker);
    const threadId = site.threadId;
    const executor = site.executor;
    /** The executor proves its grant on its own thread before it uses any preview tool. */
    async function openTab(url: string, port: number) {
      const checkout = accepted(
        await executor.callTool("inspectCheckout", { threadId }),
        "checkoutObserved",
      ).checkout;
      if (checkout.kind !== "available") throw Error("The executor's checkout is unavailable");
      const observed = observationOf(await executor.callTool("port.observe", { threadId }), port);
      if (!observed.service) throw Error("The listener has no verified service");
      const opened = accepted(
        await executor.callTool("preview.open", {
          threadId,
          service: observed.service,
          requestedUrl: url,
          host: { kind: "environmentBrowser" },
        }),
        "previewOpened",
      ).snapshot;
      await owner.watch(opened.address);
      const settled = await owner.state(
        opened.address,
        (snapshot) =>
          snapshot.navigation.kind === "success" || snapshot.navigation.kind === "loadFailed",
      );
      return { opened, settled, service: observed.service };
    }
    let tab: PreviewTabSnapshot | null = null;
    if (page.open !== false) {
      if (!service) throw Error("A loaded tab needs the terminal service");
      const loaded = await openTab(service.url(page.path ?? "/"), service.port);
      if (loaded.settled.navigation.kind !== "success")
        throw Error("Preview fixture initial navigation failed");
      tab = loaded.settled;
    }
    return {
      site,
      threadId,
      executor,
      owner,
      viewOnly,
      operator,
      service,
      tab,
      /** Everything the fixture processes reported: bind events, requests and page signals. */
      observations: site.events,
      openTab,
      /** Read the tab list through the executor's grant. */
      async tabs() {
        return accepted(await executor.callTool("preview.list", { threadId }), "previewList").tabs;
      },
      close,
    };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
export type PreviewCase = Awaited<ReturnType<typeof startPreviewCase>>;
export type { PreviewDevice };

/** Read one pixel of a non-interlaced 8-bit RGB or RGBA PNG, which is what the browser captures. */
export function pngPixel(png: Uint8Array, x: number, y: number) {
  const bytes = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const data: Buffer[] = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      channels = body[9] === 6 ? 4 : body[9] === 2 ? 3 : 0;
      if (body[8] !== 8 || !channels || body[12] !== 0) throw Error("Unsupported PNG layout");
    }
    if (type === "IDAT") data.push(body);
    offset += 12 + length;
  }
  if (x >= width || y >= height) throw Error("Pixel outside the captured frame");
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  let previous = Buffer.alloc(stride);
  for (let row = 0; row <= y; row++) {
    const start = row * (stride + 1);
    const filter = raw[start];
    const line = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? line[i - channels]! : 0;
      const up = previous[i]!;
      const corner = i >= channels ? previous[i - channels]! : 0;
      const estimate = left + up - corner;
      const paeth =
        Math.abs(estimate - left) <= Math.abs(estimate - up) &&
        Math.abs(estimate - left) <= Math.abs(estimate - corner)
          ? left
          : Math.abs(estimate - up) <= Math.abs(estimate - corner)
            ? up
            : corner;
      const add =
        filter === 1
          ? left
          : filter === 2
            ? up
            : filter === 3
              ? (left + up) >> 1
              : filter === 4
                ? paeth
                : 0;
      line[i] = (line[i]! + add) & 255;
    }
    previous = line;
  }
  return { width, height, rgb: [...previous.subarray(x * channels, x * channels + 3)] };
}

async function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  const child = spawn(command, args, { stdio: "inherit", env });
  const [code] = await once(child, "close");
  return typeof code === "number" ? code : 1;
}
async function output(command: string, args: string[]) {
  const child = Bun.spawn([command, ...args], { stdout: "pipe", stderr: "ignore" });
  const [code, text] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  if (code !== 0) throw Error(`${command} ${args[0]} failed`);
  return text.trim();
}
const compose = (runId: string, ...args: string[]) => [
  "compose",
  "-p",
  runId,
  "-f",
  composeFile,
  ...args,
];

/** Close what this process still owns, then remove the case directory and any routed topology. */
export async function cleanPreviewCases(directory: string) {
  await Promise.allSettled([...sites].map((site) => site.close()));
  sites.clear();
  if (binaryRoot) await rm(binaryRoot, { recursive: true, force: true });
  binary = undefined;
  binaryRoot = undefined;
  const resolved = await realpath(directory).catch(() => null);
  if (!resolved) return;
  if (resolved === "/" || resolved === process.cwd() || resolved === (await realpath(tmpdir())))
    throw Error("Refusing to clean a broad preview fixture directory");
  const manifest = await Bun.file(join(resolved, "preview-fixture.json"))
    .json()
    .catch(() => null);
  const verified = v.safeParse(fixtureManifest, manifest);
  if (!verified.success || (await realpath(verified.output.directory)) !== resolved)
    throw Error("Preview fixture manifest does not match the requested directory");
  const failures: string[] = [];
  if (verified.output.runId) {
    const down = await run(
      "docker",
      compose(verified.output.runId, "down", "--volumes", "--remove-orphans"),
    );
    if (down !== 0) failures.push("Compose teardown failed");
  }
  await rm(resolved, { recursive: true, force: true });
  if (failures.length) throw Error(failures.join("; "));
}

if (import.meta.main) {
  const [action, ...options] = process.argv.slice(2);
  const directoryIndex = options.indexOf("--dir");
  const directory = directoryIndex >= 0 ? options[directoryIndex + 1] : undefined;
  if (!directory || directory.startsWith("-")) throw Error("Expected --dir DIR");
  // Cleaning twice, or after a run that already cleaned, finds nothing and succeeds.
  if (action === "clean") await cleanPreviewCases(directory);
  else if (action === "run") {
    await mkdir(directory, { recursive: true });
    const root = await realpath(directory);
    const caseSet = v.parse(
      v.picklist(["native", "routed"]),
      options[options.indexOf("--case-set") + 1],
    );
    const record = (manifest: v.InferInput<typeof fixtureManifest>) =>
      writeFile(
        join(root, "preview-fixture.json"),
        JSON.stringify(v.parse(fixtureManifest, manifest)),
        {
          mode: 0o600,
        },
      );
    let result = 1;
    try {
      if (caseSet === "native") {
        const { nativeBrowserSkipReason } = await import("../../fixtures/shared/browser-selection");
        const skipped = await nativeBrowserSkipReason();
        if (skipped && process.env.CI === "true") throw Error(skipped);
        const browserPath =
          process.env.KRAKA_BROWSER === "chromium"
            ? chromium.executablePath()
            : process.env.KRAKA_PREVIEW_CHROME;
        await record({ marker: "kraka-preview-fixture", directory: root, caseSet });
        result = await run(
          process.execPath,
          [
            "tools/live/run-live.ts",
            "suite",
            "tools/live/dedicated/development-preview.live.test.ts",
          ],
          {
            ...process.env,
            KRAKA_PREVIEW_CASES: caseSet,
            KRAKA_PREVIEW_CASE_DIR: root,
            ...(browserPath ? { KRAKA_PREVIEW_CHROME: browserPath } : {}),
          },
        );
      } else {
        const runId = process.env.RUN_ID ?? `kraka-preview-${crypto.randomUUID()}`;
        // Record the project before starting it, so a failed start is still cleaned up.
        await record({ marker: "kraka-preview-fixture", directory: root, caseSet, runId });
        const up = await run("docker", compose(runId, "up", "-d", "--build", "--wait"));
        if (up !== 0) throw Error("The routed browser network did not start");
        const inDesktop = (...args: string[]) =>
          output("docker", compose(runId, "exec", "-T", "desktop", ...args));
        const versions = {
          engine: await output("docker", ["version", "--format", "{{.Server.Version}}"]),
          compose: await output("docker", ["compose", "version", "--short"]),
          image: await output("docker", [
            "image",
            "inspect",
            "--format",
            "{{.Id}}",
            `${runId}-browser-peer`,
          ]),
          browser: await inDesktop(
            "bun",
            "-e",
            'import {chromium} from "playwright";const b=await chromium.launch();console.log(b.version());await b.close()',
          ),
          bun: await inDesktop("bun", "--version"),
        };
        await record({
          marker: "kraka-preview-fixture",
          directory: root,
          caseSet,
          runId,
          versions,
        });
        console.log("Routed preview fixture " + JSON.stringify(versions));
        // The phone's loopback decoy lives in the phone's own network namespace.
        const decoy = await run(
          "docker",
          compose(
            runId,
            "exec",
            "-T",
            "-d",
            "mobile",
            "bun",
            "tools/fixtures/preview/preview-decoy.ts",
          ),
        );
        const listening =
          decoy === 0 &&
          (await run(
            "docker",
            compose(
              runId,
              "exec",
              "-T",
              "mobile",
              "timeout",
              "30",
              "sh",
              "-c",
              "until [ -S /fixture/preview-decoy.sock ]; do sleep 0.2; done",
            ),
          )) === 0;
        if (!listening) throw Error("The phone loopback decoy did not start");
        result = await run(
          "docker",
          compose(
            runId,
            "exec",
            "-T",
            "-e",
            "KRAKA_PREVIEW_CASES=routed",
            "-e",
            "NO_COLOR=1",
            "desktop",
            "bun",
            "tools/live/run-live.ts",
            "suite",
            "tools/live/dedicated/development-preview.live.test.ts",
          ),
        );
      }
    } finally {
      await cleanPreviewCases(root);
    }
    if (result !== 0) process.exitCode = result;
  } else throw Error("Expected run or clean");
}
