// Live cases 5; exact names [
//   "1. Observe and act",
//   "2. Wait for the page",
//   "3. Owner takes the tab (S-WORK-032)",
//   "4. Read-only viewer (S-WORK-035)",
//   "5. Host exits during a wait"
// ]
import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import * as v from "valibot";
import {
  PreviewNavigationIdSchema,
  type CommandReceipt,
  type PreviewAction,
  type PreviewObservation,
  type PreviewReadPart,
} from "@kraka/protocol";
import { accepted } from "../../fixtures/common/writer-fixture";
import { nativeBrowserSkipReason } from "../../fixtures/shared/browser-selection";
import { commandId } from "../../fixtures/common/paired-project";
import { actionsPatch } from "../../fixtures/shared/preview-actions-page";
import {
  cleanPreviewCases,
  pngPixel,
  startPreviewCase,
  type PreviewCase,
  type PreviewDevice,
} from "./preview-fixture";

if (process.env.KRAKA_BROWSER === "chromium")
  process.env.KRAKA_PREVIEW_CHROME ??= chromium.executablePath();
const skipped = await nativeBrowserSkipReason();
if (skipped && process.env.CI === "true") throw Error(skipped);
if (skipped) console.info(skipped);
// A caller that names the directory can clean it after an interrupted run:
// bun tools/live/dedicated/preview-fixture.ts clean --dir DIR
const named = process.env.KRAKA_PREVIEW_ACTIONS_DIR;
if (named) await mkdir(named, { recursive: true });
const root = named
  ? await realpath(named)
  : await mkdtemp(join(tmpdir(), "kraka-preview-actions-"));
await writeFile(
  join(root, "preview-fixture.json"),
  JSON.stringify({ marker: "kraka-preview-fixture", directory: root, caseSet: "native" }),
);
afterAll(async () => {
  await cleanPreviewCases(root);
}, 60_000);

/** Starting a daemon, a shell and a browser outlasts the default test deadline on every runner. */
const caseDeadlineMs = 150_000;
const waitMs = 30_000;
const marker = "actions-service";

const hostEvent = v.object({
  kind: v.string(),
  commandId: v.optional(v.string()),
  state: v.optional(v.string()),
  outcome: v.optional(v.string()),
  dispatches: v.optional(v.number()),
  tabId: v.optional(v.string()),
  dialogId: v.optional(v.string()),
  message: v.optional(v.string()),
  navigationId: v.optional(v.string()),
  vector: v.optional(v.array(v.boolean())),
  listening: v.optional(v.boolean()),
  results: v.optional(v.number()),
  hostGeneration: v.optional(v.string()),
  product: v.optional(v.string()),
});
type HostEvent = v.InferOutput<typeof hostEvent>;
const domEvent = v.object({
  seq: v.number(),
  type: v.string(),
  target: v.string(),
  value: v.nullable(v.string()),
});
type DomEvent = v.InferOutput<typeof domEvent>;
type Loaded = PreviewCase & { tab: NonNullable<PreviewCase["tab"]> };

let recorded = false;
async function withCase(
  actors: Parameters<typeof startPreviewCase>[0]["actors"],
  run: (fixture: Loaded, page: ReturnType<typeof driver>) => Promise<void>,
) {
  const dir = await mkdtemp(join(root, "case-"));
  // The initializer returns only after the packaged host loaded the page's first navigation.
  const fixture = await startPreviewCase({ dir, actors, page: { marker, path: "/actions" } });
  try {
    const { tab } = fixture;
    if (!tab || tab.navigation.kind !== "success") throw Error("The actions page did not load");
    const launched = await host(fixture, "the loading host's launch record", (event) => {
      return event.kind === "hostLaunched" && event.hostGeneration === tab.address.hostGeneration;
    });
    if (!recorded) {
      recorded = true;
      console.log(
        "Preview actions fixture " +
          JSON.stringify({ bun: Bun.version, host: "kraka 0.1.0", browser: launched.product }),
      );
    }
    const loaded = { ...fixture, tab };
    await run(loaded, driver(loaded));
  } finally {
    await fixture.close();
    await rm(dir, { recursive: true, force: true });
  }
}

/** The next matching report of the loading host, read from the fixture's private pipe. */
async function host(
  fixture: PreviewCase,
  label: string,
  match: (event: HostEvent) => boolean,
  since = 0,
) {
  const found = await fixture.site.until(
    label,
    (event) => event.kind === "previewHost" && match(v.parse(hostEvent, event.detail)),
    since,
  );
  return v.parse(hostEvent, found.detail);
}
/** The next matching DOM event the page itself reported. */
async function dom(
  fixture: PreviewCase,
  label: string,
  match: (event: DomEvent) => boolean,
  since = 0,
) {
  const found = await fixture.site.until(
    label,
    (event) => event.kind === "dom" && match(v.parse(domEvent, event.detail)),
    since,
  );
  return v.parse(domEvent, found.detail);
}
const domEvents = (fixture: PreviewCase) =>
  fixture.observations.items
    .filter((event) => event.kind === "dom")
    .map((event) => v.parse(domEvent, event.detail));

/** The executor's page operations on the case's tab, at the control epoch the case tracks. */
function driver(fixture: Loaded) {
  const { executor, tab } = fixture;
  const address = tab.address;
  if (tab.navigation.kind !== "success") throw Error("Missing the loaded navigation");
  const state = { navigationId: tab.navigation.navigationId, epoch: tab.control.epoch };
  const act = (action: PreviewAction, id = commandId()) =>
    executor.callTool(
      "preview.act",
      { address, navigationId: state.navigationId, controlEpoch: state.epoch, action },
      id,
    );
  return {
    address,
    state,
    act,
    async done(action: PreviewAction) {
      return accepted(await act(action), "previewActed").result;
    },
    async read(parts: PreviewReadPart[]) {
      return accepted(
        await executor.callTool("preview.read", {
          address,
          navigationId: state.navigationId,
          parts,
        }),
        "previewObserved",
      ).observation;
    },
  };
}
function control(observation: PreviewObservation, name: string) {
  const found = (observation.controls?.elements ?? []).filter((element) => element.name === name);
  if (found.length !== 1) throw Error(`Expected one control named ${name}, found ${found.length}`);
  return found[0]!;
}
/** The page's own text sits at the top left, so its background is read near the opposite corner. */
function background(png: Uint8Array) {
  const { width, height } = pngPixel(png, 0, 0);
  return pngPixel(png, width - 8, height - 8).rgb;
}
async function frame(
  device: PreviewDevice,
  subscriptionId: string,
  after: bigint,
  rgb?: readonly number[],
) {
  const update = await device.previews
    .until(
      (item) =>
        item.kind === "frame" &&
        item.frame.subscriptionId === subscriptionId &&
        BigInt(item.frame.frameNumber) > after &&
        (!rgb || background(item.bytes).every((value, index) => value === rgb[index])),
      0,
      waitMs,
    )
    .catch((cause) => {
      throw Error(`Missing a frame after ${after}${rgb ? " showing " + rgb.join("/") : ""}`, {
        cause,
      });
    });
  if (update.kind !== "frame") throw Error("Expected a preview frame");
  return update;
}
const missingChange = (fixture: PreviewCase, receipt: CommandReceipt) =>
  expect(receipt).toMatchObject({
    kind: "rejected",
    failure: {
      kind: "missingPermission",
      permission: "workspace.change",
      target: { kind: "thread", threadId: fixture.threadId },
    },
  });

test.skipIf(!!skipped)(
  "1. Observe and act",
  () =>
    withCase(["executor", "owner"], async (fixture, page) => {
      const { owner, executor } = fixture;
      const { address, state } = page;
      const ready = await dom(fixture, "the page's ready event", (event) => event.type === "ready");
      const facts = v.parse(
        v.object({ loggedAt: v.number(), innerWidth: v.number(), innerHeight: v.number() }),
        JSON.parse(ready.value ?? ""),
      );
      const first = await page.read(["text", "controls", "diagnostics", "screenshot"]);
      expect(first).toMatchObject({
        address,
        navigationId: state.navigationId,
        controlEpoch: "1",
        dialog: null,
        // The executor's bridge has no content stream to carry a picture.
        unavailable: ["screenshot"],
      });
      expect(first.text?.value).toContain("Preview actions");
      const snapshotId = first.controls?.snapshotId;
      const reference = {
        address,
        navigationId: state.navigationId,
        snapshotId,
        controlEpoch: "1",
      };
      expect(first.controls?.elements.find((element) => element.tag === "h1")).toMatchObject({
        text: "Preview actions",
        visible: true,
        reference,
      });
      for (const name of ["Name", "Color", "Token A", "Target B", "Counter", "Ask"])
        expect(control(first, name)).toMatchObject({ visible: true, enabled: true, reference });
      expect(control(first, "Color").value).toBe("red");
      const logged = first.diagnostics?.find((entry) => entry.type === "console");
      expect(logged?.text).toBe("fixture-console " + facts.loggedAt);
      expect(Math.abs((logged?.sampledAt ?? 0) - facts.loggedAt)).toBeLessThan(5_000);

      // The page's script thread is kept busy while the first text arrives. The page has never
      // held focus, and typing reports done only once the field holds it and has the text.
      await page.done({
        kind: "evaluate",
        expression:
          "(() => { window.busy = setInterval(() => { const end = performance.now() + 40; while (performance.now() < end); }, 0); })()",
      });
      expect(
        await page.done({ kind: "type", element: control(first, "Name").reference, text: "Ada" }),
      ).toMatchObject({ effect: "completed", action: "type" });
      const typed = await dom(fixture, "the name's input event", (event) => event.type === "input");
      expect(typed).toMatchObject({ target: "name", value: "Ada" });
      await page.done({
        kind: "evaluate",
        expression: "(() => { clearInterval(window.busy); })()",
      });
      // An element that cannot take the focus is refused, not reported as typed into.
      const heading = first.controls?.elements.find((element) => element.tag === "h1");
      if (!heading) throw Error("Missing the heading");
      expect(
        await page.act({ kind: "type", element: heading.reference, text: "lost" }),
      ).toMatchObject({
        kind: "rejected",
        failure: { kind: "previewRefused", reason: "elementUnavailable" },
      });
      await page.done({
        kind: "select",
        element: control(first, "Color").reference,
        values: ["blue"],
      });
      const chosen = await dom(
        fixture,
        "the colour's change event",
        (event) => event.type === "change" && event.target === "color",
      );
      expect(chosen.value).toBe("blue");
      await page.done({
        kind: "drag",
        from: control(first, "Token A").reference,
        to: control(first, "Target B").reference,
      });
      const dropped = await dom(fixture, "the drop on target B", (event) => event.type === "drop");
      expect(dropped).toMatchObject({ target: "target-b", value: "token-a" });
      await page.done({ kind: "click", element: control(first, "Counter").reference });
      const counted = await dom(fixture, "the counter's click", (event) => event.type === "click");
      expect(counted).toMatchObject({ target: "counter", value: "1" });

      // The click that opens the prompt stays in flight until the dialog is answered.
      const since = fixture.observations.items.length;
      const asking = page.act({ kind: "click", element: control(first, "Ask").reference });
      const opened = await host(
        fixture,
        "the dialog-open event",
        (event) => event.kind === "dialogOpen" && event.tabId === address.tabId,
        since,
      );
      const blocked = await page.read(["diagnostics", "text"]);
      expect(blocked.dialog).toMatchObject({
        dialogId: opened.dialogId,
        type: "prompt",
        message: "Name?",
        defaultPrompt: "nobody",
      });
      expect(blocked.unavailable).toEqual(["text"]);
      if (!blocked.dialog) throw Error("Missing the open dialog");
      expect(
        await page.done({
          kind: "dialog",
          dialogId: blocked.dialog.dialogId,
          response: "accept",
          promptText: "Grace Hopper",
        }),
      ).toMatchObject({ effect: "completed", action: "dialog" });
      expect(accepted(await asking, "previewActed").result).toMatchObject({
        effect: "completed",
        action: "click",
      });
      const answered = await dom(
        fixture,
        "the prompt's answer",
        (event) => event.type === "prompt",
      );
      expect(answered.value).toBe("Grace Hopper");
      expect(
        await executor.callTool("preview.act", {
          address,
          navigationId: state.navigationId,
          controlEpoch: state.epoch,
          action: { kind: "dialog", dialogId: blocked.dialog.dialogId, response: "dismiss" },
        }),
      ).toMatchObject({
        kind: "rejected",
        failure: { kind: "previewRefused", reason: "dialogUnavailable" },
      });

      // The page's own ledger and the events it reported are the same list in the same order.
      const evaluated = await page.done({ kind: "evaluate", expression: "window.ledger" });
      if (evaluated.effect !== "completed" || evaluated.value === undefined)
        throw Error("The evaluation returned no value");
      const ledger = v.parse(v.array(domEvent), JSON.parse(evaluated.value));
      expect(ledger).toEqual(domEvents(fixture));
      expect(ledger.filter((event) => event.type === "drop")).toEqual([dropped]);
      expect(ledger.filter((event) => event.type === "click")).toEqual([counted]);
      expect(ledger.filter((event) => event.type === "input")).toEqual([typed]);
      expect(
        await page.done({
          kind: "evaluate",
          expression: "(() => { throw new TypeError('no'); })()",
        }),
      ).toMatchObject({ effect: "evaluationFailed", error: { name: "TypeError" } });

      // The viewing device's own subscription carries the picture the read names.
      const shot = accepted(
        await owner.request("preview.read", {
          address,
          navigationId: state.navigationId,
          parts: ["screenshot"],
        }),
        "previewObserved",
      ).observation.screenshot;
      if (!shot) throw Error("The viewing device received no screenshot reference");
      expect(shot.mediaType).toBe("image/png");
      expect(shot.capturedAt).toBeGreaterThanOrEqual(facts.loggedAt);
      const picture = await owner.previews.until(
        (item) => item.kind === "frame" && item.frame.content === shot.content,
        0,
        waitMs,
      );
      if (picture.kind !== "frame") throw Error("Expected the screenshot's frame");
      expect(picture.bytes.byteLength).toBe(shot.byteLength);
      const scale = shot.width / facts.innerWidth;
      const pixel = pngPixel(
        picture.bytes,
        Math.round((actionsPatch.left + actionsPatch.width / 2) * scale),
        Math.round((actionsPatch.top + actionsPatch.height / 2) * scale),
      );
      expect({ width: pixel.width, height: pixel.height }).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(pixel.rgb).toEqual(actionsPatch.rgb);
    }),
  caseDeadlineMs,
);

test.skipIf(!!skipped)(
  "2. Wait for the page",
  () =>
    withCase(["executor", "owner"], async (fixture, page) => {
      const { executor, service } = fixture;
      const { address, state } = page;
      if (!service) throw Error("Missing the terminal service");
      const wait = (conditions: unknown[], timeoutMs?: number, id = commandId()) => ({
        id,
        result: executor.callTool(
          "preview.wait",
          {
            commandId: id,
            address,
            navigationId: state.navigationId,
            conditions,
            ...(timeoutMs === undefined ? {} : { timeoutMs }),
          },
          id,
        ),
      });
      const installed = (id: string, since: number) =>
        host(
          fixture,
          "the wait's installed listener",
          (event) =>
            event.kind === "waitListenerInstalled" &&
            event.commandId === id &&
            event.navigationId === state.navigationId,
          since,
        );
      const sample = (id: string, vector: boolean[], since: number) =>
        host(
          fixture,
          `the sample ${JSON.stringify(vector)}`,
          (event) =>
            event.kind === "waitSample" &&
            event.commandId === id &&
            JSON.stringify(event.vector) === JSON.stringify(vector),
          since,
        );
      const removed = (id: string, outcome: string, since: number) =>
        host(
          fixture,
          "the wait's listener removal",
          (event) =>
            event.kind === "waitListenerRemoved" &&
            event.commandId === id &&
            event.outcome === outcome,
          since,
        );

      let since = fixture.observations.items.length;
      const first = wait([
        { kind: "url", url: service.url("/actions") },
        { kind: "element", selector: "#late", state: "visible" },
        { kind: "text", text: "ready-text" },
      ]);
      await installed(first.id, since);
      await sample(first.id, [true, false, false], since);
      await page.done({
        kind: "evaluate",
        expression: "(() => { late.textContent = 'wrong-text'; late.hidden = false; })()",
      });
      // The element is there with the wrong text. The wait keeps listening and has answered nothing.
      expect(await sample(first.id, [true, true, false], since)).toMatchObject({
        listening: true,
        results: 0,
      });
      await page.done({
        kind: "evaluate",
        expression: "(() => { late.textContent = 'ready-text'; })()",
      });
      const matching = await sample(first.id, [true, true, true], since);
      expect(matching).toMatchObject({ listening: true, results: 0 });
      expect(accepted(await first.result, "previewWaited").result).toMatchObject({
        commandId: first.id,
        address,
        navigationId: state.navigationId,
        outcome: "satisfied",
      });
      await removed(first.id, "satisfied", since);

      since = fixture.observations.items.length;
      const impossible = wait([{ kind: "text", text: "never-rendered" }], 750);
      await installed(impossible.id, since);
      expect(accepted(await impossible.result, "previewWaited").result).toMatchObject({
        commandId: impossible.id,
        navigationId: state.navigationId,
        outcome: "timedOut",
      });
      await removed(impossible.id, "timedOut", since);

      since = fixture.observations.items.length;
      const pending = wait([{ kind: "text", text: "never-rendered" }], 120_000);
      await installed(pending.id, since);
      const replacement = v.parse(PreviewNavigationIdSchema, crypto.randomUUID());
      accepted(
        await executor.callTool("preview.navigate", {
          address,
          controlEpoch: state.epoch,
          navigationId: replacement,
          requestedUrl: service.url("/actions?second"),
        }),
        "actionAccepted",
      );
      // The answer names the navigation the wait was bound to, not the one that replaced it.
      expect(accepted(await pending.result, "previewWaited").result).toMatchObject({
        commandId: pending.id,
        address,
        navigationId: state.navigationId,
        outcome: "navigationChanged",
      });
      await removed(pending.id, "navigationChanged", since);
    }),
  caseDeadlineMs,
);

test.skipIf(!!skipped)(
  "3. Owner takes the tab (S-WORK-032)",
  () =>
    withCase(["executor", "owner"], async (fixture, page) => {
      const { owner, executor } = fixture;
      const { address } = page;
      const executorOwner = {
        kind: "executor",
        instanceId: executor.instanceId,
        attemptId: executor.attemptId,
      };
      const before = await page.read(["controls", "text"]);
      expect(before.text?.value).toContain("Count 0");
      const queued = commandId();
      const since = fixture.observations.items.length;
      const barrier = (state: string) =>
        host(
          fixture,
          `the click's ${state} barrier`,
          (event) =>
            event.kind === "barrier" && event.commandId === queued && event.state === state,
          since,
        );
      fixture.site.order({ op: "barrier", commandId: queued });
      await barrier("armed");
      // The click is accepted at epoch 1 and held at the point just before its dispatch.
      const click = page.act(
        { kind: "click", element: control(before, "Counter").reference },
        queued,
      );
      await barrier("reached");

      accepted(
        await owner.request("preview.takeControl", { address, controlEpoch: "1" }),
        "actionAccepted",
      );
      const taken = await owner.state(address, (snapshot) => snapshot.control.epoch === "2");
      expect<unknown>(taken.control).toEqual({
        epoch: "2",
        owner: { kind: "human", deviceId: owner.deviceId, connectionId: owner.connectionId },
      });
      accepted(
        await owner.request("preview.releaseControl", { address, controlEpoch: "2" }),
        "actionAccepted",
      );
      const returned = await owner.state(address, (snapshot) => snapshot.control.epoch === "3");
      expect(returned.control).toMatchObject({ epoch: "3", owner: executorOwner });

      fixture.site.order({ op: "release", commandId: queued });
      // The command is drained to its end: the host reports what became of it before the case ends.
      const disposition = await host(
        fixture,
        "the old click's disposition",
        (event) => event.kind === "disposition" && event.commandId === queued,
        since,
      );
      expect(await click).toMatchObject({
        kind: "rejected",
        commandId: queued,
        failure: {
          kind: "previewRefused",
          reason: "controlChanged",
          control: { epoch: "3", owner: executorOwner },
        },
      });
      expect(disposition).toMatchObject({ outcome: "controlChanged", dispatches: 0 });
      page.state.epoch = returned.control.epoch;
      const after = await page.read(["text"]);
      expect(after.text?.value).toContain("Count 0");
      expect<string>(after.controlEpoch).toBe("3");
      expect(domEvents(fixture).filter((event) => event.type === "click")).toEqual([]);
    }),
  caseDeadlineMs,
);

test.skipIf(!!skipped)(
  "4. Read-only viewer (S-WORK-035)",
  () =>
    withCase(["executor", "owner", "viewOnly"], async (fixture, page) => {
      const { viewOnly, service, executor } = fixture;
      const { address, state } = page;
      if (!viewOnly || !service) throw Error("Missing read-only case parts");
      const watch = await viewOnly.watch(address);
      const first = await frame(viewOnly, watch.subscriptionId, 0n);
      // Sampling needs thread.view alone, so the viewer can name an element it may not act on.
      const seen = accepted(
        await viewOnly.request("preview.read", {
          address,
          navigationId: state.navigationId,
          parts: ["controls"],
        }),
        "previewObserved",
      ).observation;
      const takeover = commandId();
      const write = commandId();
      missingChange(
        fixture,
        await viewOnly.request("preview.takeControl", { address, controlEpoch: "1" }, takeover),
      );
      missingChange(
        fixture,
        await viewOnly.request(
          "preview.act",
          {
            address,
            navigationId: state.navigationId,
            controlEpoch: "1",
            action: { kind: "click", element: control(seen, "Counter").reference },
          },
          write,
        ),
      );
      const [tab] = await fixture.tabs();
      expect(tab?.control).toMatchObject({
        epoch: "1",
        owner: {
          kind: "executor",
          instanceId: executor.instanceId,
          attemptId: executor.attemptId,
        },
      });
      expect((await page.read(["text"])).text?.value).toContain("Count 0");
      expect(
        domEvents(fixture).filter((event) => event.type !== "ready" && event.type !== "color"),
      ).toEqual([]);

      const since = fixture.observations.items.length;
      service.color("rgb(0, 128, 0)");
      await dom(fixture, "the page's new colour", (event) => event.type === "color", since);
      const fresh = await frame(
        viewOnly,
        watch.subscriptionId,
        BigInt(first.frame.frameNumber),
        [0, 128, 0],
      );
      // A frame after the new one arrives only once the viewer acknowledged the new one.
      const next = await frame(viewOnly, watch.subscriptionId, BigInt(fresh.frame.frameNumber));
      expect(BigInt(next.frame.frameNumber)).toBeGreaterThan(BigInt(fresh.frame.frameNumber));
    }),
  caseDeadlineMs,
);

test.skipIf(!!skipped)(
  "5. Host exits during a wait",
  () =>
    withCase(["executor", "owner"], async (fixture, page) => {
      const { executor, owner } = fixture;
      const { address, state } = page;
      const id = commandId();
      const since = fixture.observations.items.length;
      const waiting = executor.callTool(
        "preview.wait",
        {
          commandId: id,
          address,
          navigationId: state.navigationId,
          conditions: [{ kind: "text", text: "never-rendered" }],
          timeoutMs: 120_000,
        },
        id,
      );
      await host(
        fixture,
        "the wait's installed listener",
        (event) =>
          event.kind === "waitListenerInstalled" &&
          event.commandId === id &&
          event.navigationId === state.navigationId,
        since,
      );
      fixture.site.order({ op: "closeHost" });
      await host(
        fixture,
        "the loading host's process exit",
        (event) => event.kind === "hostExit" && event.hostGeneration === address.hostGeneration,
        since,
      );
      // The deadline is two minutes away. Only the lost host can have ended this wait.
      expect(accepted(await waiting, "previewWaited").result).toMatchObject({
        commandId: id,
        address,
        navigationId: state.navigationId,
        outcome: "hostUnavailable",
      });
      await host(
        fixture,
        "the wait's listener removal",
        (event) =>
          event.kind === "waitListenerRemoved" &&
          event.commandId === id &&
          event.outcome === "hostUnavailable",
        since,
      );
      const lost = await owner.state(
        address,
        (snapshot) => snapshot.availability === "hostDisconnected",
      );
      expect(lost.address).toEqual(address);
    }),
  caseDeadlineMs,
);
