// Live cases 4 when KRAKA_PREVIEW_CASES=native; skips allowed; exact names [
//   "1. Navigation and dimensions (native)",
//   "2. TCP without HTTP (native, S-WORK-033)",
//   "2b. TCP that never answers (native, S-WORK-033)",
//   "3. Read-only viewer (native, S-WORK-035)"
// ]
// Live cases 1 when KRAKA_PREVIEW_CASES=routed; exact names [
//   "4. Phone-local open (routed, S-WORK-031)"
// ]
import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import * as v from "valibot";
import { PREVIEW_LIMITS, PreviewNavigationIdSchema, type PortObservation } from "@kraka/protocol";
import { accepted } from "../../fixtures/common/writer-fixture";
import {
  nativeBrowserSkipReason,
  routedEnabled,
  routedSkipReason,
} from "../../fixtures/shared/browser-selection";
import {
  cleanPreviewCases,
  observationOf,
  pngPixel,
  startPreviewCase,
  type PreviewCase,
  type PreviewDevice,
} from "./preview-fixture";

const selected = process.env.KRAKA_PREVIEW_CASES ?? "native";
if (selected !== "native" && selected !== "routed")
  throw Error("Expected KRAKA_PREVIEW_CASES=native or routed");
if (process.env.KRAKA_BROWSER === "chromium")
  process.env.KRAKA_PREVIEW_CHROME ??= chromium.executablePath();
const skipped = selected === "native" ? await nativeBrowserSkipReason() : undefined;
if (skipped && process.env.CI === "true") throw Error(skipped);
if (skipped) console.info(skipped);
// The wrapper hands over its directory and cleans it. A direct run owns a fresh one.
const wrapped = process.env.KRAKA_PREVIEW_CASE_DIR;
const root = wrapped ?? (await mkdtemp(join(tmpdir(), "kraka-preview-live-")));
if (!wrapped)
  await writeFile(
    join(root, "preview-fixture.json"),
    JSON.stringify({ marker: "kraka-preview-fixture", directory: root, caseSet: selected }),
  );
afterAll(async () => {
  if (!wrapped) await cleanPreviewCases(root);
}, 60_000);

/** Starting a daemon, a shell and a browser outlasts the default test deadline on every runner. */
const caseDeadlineMs = 150_000;
const waitMs = 30_000;

async function withCase(
  options: Omit<Parameters<typeof startPreviewCase>[0], "dir">,
  run: (fixture: PreviewCase) => Promise<void>,
) {
  const dir = await mkdtemp(join(root, "case-"));
  const fixture = await startPreviewCase({ dir, ...options });
  try {
    await run(fixture);
  } finally {
    await fixture.close();
    await rm(dir, { recursive: true, force: true });
  }
}
function pageSignal(
  fixture: PreviewCase,
  label: string,
  match: (event: PreviewCase["observations"]["items"][number]) => boolean,
  since = 0,
) {
  return fixture.site.until(label, (event) => event.kind === "page" && match(event), since);
}
/** The page's text sits at the top left, so its background is read near the opposite corner. */
function background(png: Uint8Array) {
  const { width, height } = pngPixel(png, 0, 0);
  return pngPixel(png, width - 8, height - 8).rgb;
}
/** The next complete frame this subscription delivers after `after`, optionally showing a colour. */
async function frame(
  device: PreviewDevice,
  subscriptionId: string,
  after: bigint,
  rgb?: readonly [number, number, number],
) {
  const update = await device.previews
    .until(
      (item) => {
        if (item.kind !== "frame" || item.frame.subscriptionId !== subscriptionId) return false;
        if (BigInt(item.frame.frameNumber) <= after) return false;
        if (!rgb) return true;
        const pixel = background(item.bytes);
        return pixel.every((value, index) => value === rgb[index]);
      },
      0,
      waitMs,
    )
    .catch((cause) => {
      const seen = device.previews.items.map((item) =>
        item.kind === "frame"
          ? `frame ${item.frame.frameNumber} ${background(item.bytes).join("/")}`
          : item.kind === "state"
            ? `state ${item.snapshot.stateVersion}`
            : `ended ${item.reason}`,
      );
      throw Error(
        `Missing a frame after ${after}${rgb ? " showing " + rgb.join("/") : ""}; saw ${seen.slice(-8).join(", ") || "nothing"}`,
        { cause },
      );
    });
  if (update.kind !== "frame") throw Error("Expected a preview frame");
  expect(update.bytes.byteLength).toBe(update.frame.byteLength);
  return update;
}

/** Goes with a navigation result that is not the expected one: what reached the listener. */
function listenerSaw({ executor }: PreviewCase) {
  return `The raw listener had answered ${executor.rawAccepted()} requests and was holding ${executor.rawHeld()}`;
}

/** A failed page says nothing about the listener, which a new sample still finds. */
async function expectStillListening(fixture: PreviewCase, before: PortObservation) {
  const after = observationOf(
    await fixture.executor.callTool("port.observe", { threadId: fixture.threadId }),
    fixture.executor.rawPort,
  );
  expect(after.observedAt).toBeGreaterThanOrEqual(before.observedAt);
  expect(after).toMatchObject({
    kind: "listening",
    web: "unverified",
    ownership: before.ownership,
    service: before.service,
  });
}

if (selected === "native") {
  test.skipIf(!!skipped)(
    "1. Navigation and dimensions (native)",
    () =>
      withCase(
        { actors: ["executor", "owner"], page: { marker: "environment-service", open: false } },
        async (fixture) => {
          const { executor, owner, threadId } = fixture;
          const service = fixture.service;
          if (!service) throw Error("Missing terminal service");
          // The child has bound. Only now does the device subscribe to discovery.
          const observed = observationOf(
            await owner.request("port.observe", { threadId }),
            service.port,
          );
          expect(observed).toMatchObject({
            port: service.port,
            listeningAddress: { kind: "ipv4", address: "127.0.0.1" },
            kind: "listening",
            web: "unverified",
            ownership: {
              kind: "verified",
              threadId,
              process: service.process,
              registration: {
                kind: "terminal",
                terminal: { threadId, terminalId: service.session.terminalId },
              },
            },
            service: { port: service.port, process: service.process },
          });
          const first = await fixture.openTab(service.url("/first"), service.port);
          expect(first.opened).toMatchObject({
            stateVersion: "1",
            title: service.url("/first"),
            navigation: { kind: "idle" },
            control: {
              epoch: "1",
              owner: {
                kind: "executor",
                instanceId: executor.instanceId,
                attemptId: executor.attemptId,
              },
            },
          });
          expect(first.settled.navigation).toMatchObject({
            kind: "success",
            requestedUrl: service.url("/first"),
            accessUrl: service.url("/first"),
          });
          const address = first.opened.address;
          const navigationId = v.parse(PreviewNavigationIdSchema, crypto.randomUUID());
          const since = fixture.observations.items.length;
          accepted(
            await executor.callTool("preview.navigate", {
              address,
              controlEpoch: first.settled.control.epoch,
              navigationId,
              requestedUrl: service.url("/second"),
            }),
            "actionAccepted",
          );
          // The host reports this navigation under the ID the executor chose.
          const second = await owner.state(
            address,
            (snapshot) =>
              snapshot.navigation.kind === "success" &&
              snapshot.navigation.navigationId === navigationId,
          );
          expect(second.navigation).toMatchObject({
            kind: "success",
            navigationId,
            requestedUrl: service.url("/second"),
            accessUrl: service.url("/second"),
          });
          const loaded = await pageSignal(
            fixture,
            "the second page's signal",
            (event) => event.path === "/second",
            since,
          );
          expect(loaded.marker).toBe("environment-service");
          accepted(
            await executor.callTool("preview.resize", {
              address,
              controlEpoch: second.control.epoch,
              width: 800,
              height: 600,
            }),
            "actionAccepted",
          );
          // The page itself reports the dimensions it now has.
          const resized = await pageSignal(
            fixture,
            "the page's 800 by 600 signal",
            (event) =>
              event.instance === loaded.instance && event.width === 800 && event.height === 600,
            since,
          );
          expect(resized.path).toBe("/second");
          const [listed, ...others] = await fixture.tabs();
          expect(others).toEqual([]);
          expect(listed).toMatchObject({
            address,
            viewport: { width: 800, height: 600 },
            navigation: { kind: "success", navigationId, requestedUrl: service.url("/second") },
            control: {
              epoch: "1",
              owner: {
                kind: "executor",
                instanceId: executor.instanceId,
                attemptId: executor.attemptId,
              },
            },
          });
        },
      ),
    caseDeadlineMs,
  );

  test.skipIf(!!skipped)(
    "2. TCP without HTTP (native, S-WORK-033)",
    () =>
      withCase(
        { actors: ["executor", "owner"], page: { marker: "unused", open: false, service: false } },
        async (fixture) => {
          const { executor, owner, threadId } = fixture;
          // The executor's own process holds a listener that reads each request, answers with
          // bytes that are not HTTP and closes the connection.
          const before = observationOf(
            await owner.request("port.observe", { threadId }),
            executor.rawPort,
          );
          expect(before).toMatchObject({
            port: executor.rawPort,
            kind: "listening",
            web: "unverified",
            ownership: {
              kind: "verified",
              threadId,
              process: executor.process,
              registration: { kind: "executor", instanceId: executor.instanceId },
            },
          });
          expect(await fixture.tabs()).toEqual([]);
          expect(executor.rawAccepted()).toBe(0);
          const url = `http://127.0.0.1:${executor.rawPort}/`;
          const { opened, settled } = await fixture.openTab(url, executor.rawPort);
          expect(opened.navigation).toEqual({ kind: "idle" });
          // The listener answered, and what it sent is not a web page: a network failure.
          expect(settled.navigation, listenerSaw(fixture)).toMatchObject({
            kind: "loadFailed",
            reason: "network",
            requestedUrl: url,
          });
          await fixture.site.until(
            "the raw listener's answer to the page request",
            (event) => event.kind === "accepted" && event.attempt === executor.attemptId,
          );
          expect(executor.rawAccepted()).toBeGreaterThan(0);
          expect(executor.rawHeld()).toBe(0);
          await expectStillListening(fixture, before);
          const [tab] = await fixture.tabs();
          if (tab?.navigation.kind !== "loadFailed") throw Error("Expected the failed navigation");
          expect<unknown>(tab.navigation).toEqual(settled.navigation);
        },
      ),
    caseDeadlineMs,
  );

  test.skipIf(!!skipped)(
    "2b. TCP that never answers (native, S-WORK-033)",
    () =>
      withCase(
        { actors: ["executor", "owner"], page: { marker: "unused", open: false, service: false } },
        async (fixture) => {
          const { executor, owner, threadId } = fixture;
          const before = observationOf(
            await owner.request("port.observe", { threadId }),
            executor.rawPort,
          );
          const base = `http://127.0.0.1:${executor.rawPort}`;
          const { opened, settled } = await fixture.openTab(`${base}/`, executor.rawPort);
          expect(settled.navigation, listenerSaw(fixture)).toMatchObject({
            kind: "loadFailed",
            reason: "network",
          });
          // Under /silent the same listener reads the request and then neither answers nor
          // closes. Only the navigation's own deadline can end that, and the caller sets it.
          const timeoutMs = 2_000;
          expect(timeoutMs).not.toBe(PREVIEW_LIMITS.navigationTimeoutMs);
          const navigationId = v.parse(PreviewNavigationIdSchema, crypto.randomUUID());
          const silent = `${base}/silent`;
          accepted(
            await executor.callTool("preview.navigate", {
              address: opened.address,
              controlEpoch: settled.control.epoch,
              navigationId,
              requestedUrl: silent,
              timeoutMs,
            }),
            "actionAccepted",
          );
          const ofThis = (snapshot: typeof settled) =>
            snapshot.navigation.kind !== "idle" &&
            snapshot.navigation.navigationId === navigationId;
          const expired = await owner.state(
            opened.address,
            (snapshot) => ofThis(snapshot) && snapshot.navigation.kind === "loadFailed",
            timeoutMs,
          );
          expect(expired.navigation, listenerSaw(fixture)).toMatchObject({
            kind: "loadFailed",
            reason: "timeout",
            navigationId,
            requestedUrl: silent,
          });
          expect(expired.availability).toBe("available");
          // The request reached the listener, which is still holding it.
          await fixture.site.until(
            "the raw listener holding the page request",
            (event) => event.kind === "held" && event.attempt === executor.attemptId,
          );
          expect(executor.rawHeld()).toBe(1);
          // The product waited out the whole deadline before it gave up.
          const loading = owner
            .states(opened.address)
            .find((snapshot) => ofThis(snapshot) && snapshot.navigation.kind === "loading");
          if (loading?.navigation.kind !== "loading" || expired.navigation.kind !== "loadFailed")
            throw Error("Missing the navigation's loading state");
          expect(
            expired.navigation.sampledAt - loading.navigation.startedAt,
          ).toBeGreaterThanOrEqual(timeoutMs);
          await expectStillListening(fixture, before);
          // The tab is usable after an expired navigation, and the next result is its own.
          const answered = executor.rawAccepted();
          const again = v.parse(PreviewNavigationIdSchema, crypto.randomUUID());
          accepted(
            await executor.callTool("preview.navigate", {
              address: opened.address,
              controlEpoch: expired.control.epoch,
              navigationId: again,
              requestedUrl: `${base}/again`,
            }),
            "actionAccepted",
          );
          const [tab] = await fixture.tabs();
          expect(tab?.navigation, listenerSaw(fixture)).toMatchObject({
            kind: "loadFailed",
            reason: "network",
            navigationId: again,
            requestedUrl: `${base}/again`,
          });
          expect(executor.rawAccepted()).toBeGreaterThan(answered);
          expect(executor.rawHeld()).toBe(1);
        },
      ),
    caseDeadlineMs,
  );

  test.skipIf(!!skipped)(
    "3. Read-only viewer (native, S-WORK-035)",
    () =>
      withCase(
        { actors: ["executor", "owner", "viewOnly"], page: { marker: "environment-service" } },
        async (fixture) => {
          const { viewOnly, service, tab } = fixture;
          if (!viewOnly || !service || !tab) throw Error("Missing read-only case parts");
          const watch = await viewOnly.watch(tab.address);
          const first = await frame(viewOnly, watch.subscriptionId, 0n);
          expect(String(first.frame.frameNumber)).toBe("1");
          const [before] = await fixture.tabs();
          if (!before?.viewport) throw Error("Missing the original viewport");
          const refusal = (receipt: Awaited<ReturnType<PreviewDevice["request"]>>) =>
            expect(receipt).toMatchObject({
              kind: "rejected",
              failure: {
                kind: "missingPermission",
                permission: "workspace.change",
                target: { kind: "thread", threadId: fixture.threadId },
              },
            });
          refusal(
            await viewOnly.request("preview.takeControl", {
              address: tab.address,
              controlEpoch: before.control.epoch,
            }),
          );
          refusal(
            await viewOnly.request("preview.resize", {
              address: tab.address,
              controlEpoch: before.control.epoch,
              width: 320,
              height: 240,
            }),
          );
          const [after] = await fixture.tabs();
          expect(after).toEqual(before);
          expect(after).toMatchObject({
            address: { host: { kind: "environmentBrowser" } },
            viewport: before.viewport,
            control: {
              epoch: "1",
              owner: {
                kind: "executor",
                instanceId: fixture.executor.instanceId,
                attemptId: fixture.executor.attemptId,
              },
            },
          });
          // A refusal leaves the picture as it was. A new colour proves the next frame is fresh.
          const since = fixture.observations.items.length;
          service.color("rgb(0, 128, 0)");
          await pageSignal(
            fixture,
            "the page's new colour",
            (event) => event.color === "rgb(0, 128, 0)",
            since,
          );
          const fresh = await frame(
            viewOnly,
            watch.subscriptionId,
            BigInt(first.frame.frameNumber),
            [0, 128, 0],
          );
          expect(BigInt(fresh.frame.frameNumber)).toBeGreaterThan(BigInt(first.frame.frameNumber));
          expect(background(first.bytes)).toEqual([255, 255, 255]);
        },
      ),
    caseDeadlineMs,
  );
  test.skip("4. Phone-local open (routed, S-WORK-031) " + routedSkipReason, () => {});
} else if (!routedEnabled) {
  test.skip("4. Phone-local open (routed, S-WORK-031) " + routedSkipReason, () => {});
} else {
  test(
    "4. Phone-local open (routed, S-WORK-031)",
    async () => {
      const { phoneLocalOpen } = await import("../../fixtures/preview/preview-routed");
      const { mobile, routedBrowser } = await import("../../fixtures/browser/browser-routed");
      const dir = await mkdtemp(join(root, "case-"));
      const decoy = (path: string) =>
        fetch(`http://localhost${path}`, { unix: "/fixture/preview-decoy.sock" }).then(
          async (response) => {
            if (!response.ok) throw Error("Phone decoy refused " + path);
            return response.text();
          },
        );
      const fixture = await startPreviewCase({
        dir,
        actors: ["executor", "owner", "operator"],
        page: { marker: "environment-service", open: false },
        daemon: {
          kind: "browser",
          listen: "0.0.0.0",
          port: 8443,
          certificate: "/fixture/leaf.pem",
          privateKey: "/fixture/leaf.key",
          publicOrigin: "https://kraka.test:8443",
        },
      });
      const remote = await routedBrowser(join(dir, "phone-profiles")).catch(async (error) => {
        await fixture.close();
        throw error;
      });
      try {
        // The phone reaches the environment only through the router from here on.
        await mobile("/routed");
        const route = JSON.parse(await mobile("/route"));
        expect(route[0].gateway).toBe("10.78.42.2");
        const phone = await remote.launch();
        try {
          await phoneLocalOpen({
            fixture,
            context: phone.context,
            decoy: {
              listen: (port) => decoy(`/listen?port=${port}`),
              count: async () => Number(await decoy("/count")),
              marker: "phone-decoy",
            },
            previewHost: /^p-[0-9a-f]{24}\.kraka\.test$/,
          });
        } finally {
          await phone.close();
        }
      } finally {
        try {
          await decoy("/stop").catch(() => {});
          await remote.close();
        } finally {
          await fixture.close();
          await rm(dir, { recursive: true, force: true });
        }
      }
    },
    caseDeadlineMs,
  );
}
