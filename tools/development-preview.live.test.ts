// Live cases 3; required groups ["1.", "2.", "3."]
import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { startPreviewCase, startRawPreviewListener } from "./preview-fixture";
import { nativeBrowserSkipReason } from "./fixtures/browser-selection";
import { writerStart } from "@kraka/environment";

const selected = process.env.KRAKA_PREVIEW_CASES ?? "native";
if (process.env.KRAKA_BROWSER === "chromium")
  process.env.KRAKA_PREVIEW_CHROME ??= chromium.executablePath();
const skipped = selected === "native" ? await nativeBrowserSkipReason() : undefined;
let root = process.env.KRAKA_PREVIEW_CASE_DIR;
const ownsRoot = !root;
if (!root) root = await mkdtemp(join(tmpdir(), "kraka-preview-live-"));
if (skipped && process.env.CI === "true") throw Error(skipped);
if (skipped) console.info(skipped);
afterAll(async () => {
  if (ownsRoot) await rm(root!, { recursive: true, force: true });
});

async function withPreview(
  run: (fixture: Awaited<ReturnType<typeof startPreviewCase>>) => Promise<void>,
) {
  const directory = await mkdtemp(join(root!, "case-"));
  const fixture = await startPreviewCase({
    dir: directory,
    actors: ["executor", "owner", "viewOnly"],
    page({ url }) {
      const instance = url.pathname === "/second" ? "second-page" : "first-page";
      return new Response(
        `<!doctype html><title>${instance}</title><main data-instance="${instance}">${instance}</main>`,
        {
          headers: {
            "content-type": "text/html",
            "set-cookie": "fixture=environment-cookie; Path=/; SameSite=Lax",
          },
        },
      );
    },
  });
  try {
    await run(fixture);
  } finally {
    await fixture.close();
    await rm(directory, { recursive: true, force: true });
  }
}

test.skipIf(!!skipped)(
  "1. HTTP navigation reports the real page and the browser's CSS viewport",
  async () => {
    await withPreview(async (fixture) => {
      const second = await fixture.navigate("/second");
      expect(second).toMatchObject({
        kind: "success",
        snapshot: {
          navigation: {
            kind: "success",
            requestedUrl: `http://127.0.0.1:${fixture.service.port}/second`,
          },
          control: {
            owner: { kind: "executor", attemptId: fixture.actors.executor.principal.attemptId },
          },
        },
      });
      const resized = await fixture.resize(800, 600);
      expect(resized?.viewport).toEqual({ width: 800, height: 600 });
      const page = await fixture.manager.inspect(fixture.tab.address, fixture.profileId);
      expect(page).toMatchObject({
        title: "second-page",
        width: 800,
        height: 600,
        cookieMarker: "environment-cookie",
        instanceMarker: "second-page",
      });
      expect(fixture.pageState.get("/second")).toBe(1);
      expect(await writerStart(fixture.service.process.pid)).toBe(
        fixture.service.process.startedAt,
      );
    });
  },
  30000,
);

test.skipIf(!!skipped)(
  "2. A raw TCP listener remains listening while HTTP navigation fails",
  async () => {
    const raw = await startRawPreviewListener();
    const directory = await mkdtemp(join(root!, "raw-case-"));
    const fixture = await startPreviewCase({
      dir: directory,
      actors: ["executor", "owner", "viewOnly"],
      servicePort: raw.port,
      allowInitialLoadFailure: true,
      openUrl: `http://127.0.0.1:${raw.port}/`,
      page: () => new Response("unused"),
    });
    try {
      expect(fixture.snapshot()?.navigation).toMatchObject({
        kind: "loadFailed",
        reason: "network",
      });
      expect(raw.requests()).toBeGreaterThan(0);
      expect(fixture.previews.serviceFor(fixture.tab.address)).toMatchObject({
        port: raw.port,
        process: fixture.service.process,
      });
    } finally {
      await fixture.close();
      await raw.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
  30000,
);

test.skipIf(!!skipped)(
  "3. A read-only attachment leaves its original owner and viewport intact",
  async () => {
    await withPreview(async (fixture) => {
      const before = fixture.snapshot();
      if (!before) throw Error("Original preview tab disappeared");
      const readOnlyAttachment = fixture.actors.viewOnly;
      expect(readOnlyAttachment.canOperate).toBe(false);
      const current = fixture.snapshot();
      if (!current) throw Error("Read-only view lost the preview tab");
      expect(current).toEqual(before);
      expect(current).toMatchObject({
        address: before.address,
        control: before.control,
        viewport: before.viewport,
      });
      const view = fixture.runtime.capture({ address: fixture.tab.address });
      expect((await view).bytes.byteLength).toBeGreaterThan(0);
      expect(fixture.snapshot()?.control).toEqual(before.control);
      expect(fixture.snapshot()?.viewport).toEqual(before.viewport);
    });
  },
  30000,
);
