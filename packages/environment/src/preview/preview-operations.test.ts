import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  BrowserProfileIdSchema,
  CommandIdSchema,
  ConnectionIdSchema,
  DevelopmentUrlSchema,
  DeviceIdSchema,
  EnvironmentGenerationSchema,
  EnvironmentIdSchema,
  HostInstanceIdSchema,
  PreviewControlEpochSchema,
  PreviewHostSchema,
  PreviewNavigationIdSchema,
  PrincipalIdSchema,
  ThreadIdSchema,
  type PreviewAct,
  type PreviewControl,
  type PreviewElementReference,
  type PreviewWait,
} from "@kraka/protocol";
import {
  DevelopmentPreviews,
  navigatePreview,
  type PreviewLoadingHost,
} from "./development-preview";
import {
  PreviewDispatchRefused,
  PreviewOperations,
  PreviewTabGate,
  PreviewWaits,
  actOnPreview,
  readPreview,
  waitForPreview,
} from "./preview-operations";
import { type PreviewHostEvent, type PreviewOperation } from "./preview-host";

const environmentId = v.parse(EnvironmentIdSchema, "environment");
const threadId = v.parse(ThreadIdSchema, "thread");
const host = v.parse(PreviewHostSchema, { kind: "environmentBrowser" });
const hostGeneration = v.parse(HostInstanceIdSchema, "browser-process");
const profile = { environmentId, host, profileId: v.parse(BrowserProfileIdSchema, "default") };
const executor = {
  kind: "executor" as const,
  instanceId: "primary" as never,
  attemptId: "attempt" as never,
};
const actor = v.parse(PrincipalIdSchema, "executor-principal");
const epoch = (value: string) => v.parse(PreviewControlEpochSchema, value);
const command = (value: string) => v.parse(CommandIdSchema, value);
const url = (path: string) => v.parse(DevelopmentUrlSchema, "http://127.0.0.1:3000" + path);

/** A loading host whose page is two arrays: the clicks it received and the wait listeners it holds. */
async function tab() {
  const previews = new DevelopmentPreviews(
    environmentId,
    v.parse(EnvironmentGenerationSchema, "d244f6ea-aff7-4b14-9129-59858bf19c1a"),
  );
  const operations = new PreviewOperations();
  const events: PreviewHostEvent[] = [];
  const waits = new PreviewWaits((event) => events.push(event));
  const clicks: string[] = [];
  const received: PreviewOperation[] = [];
  /** A command named here stops just before its last ownership check until released. */
  const barriers = new Map<string, { reached: () => void; release: Promise<void> }>();
  /** A command named here has left for the page and reports back only when released. */
  const slow = new Map<string, { started: () => void; finish: Promise<void> }>();
  const samplers: ((vector: readonly boolean[]) => void)[] = [];
  let listeners = 0;
  let gate: PreviewTabGate | undefined;
  const runtime: PreviewLoadingHost = {
    async open() {
      return { viewport: { width: 800, height: 600 } };
    },
    async navigate({ navigationId, requestedUrl }) {
      gate?.beginNavigation(navigationId);
      waits.navigationChanged();
      return { kind: "success", accessUrl: requestedUrl, sampledAt: 1, title: "page" };
    },
    async resize({ viewport }) {
      return viewport;
    },
    async capture() {
      return { bytes: new Uint8Array([1]), sampledAt: 1 };
    },
    async close() {},
    async read({ navigationId, controlEpoch }) {
      const snapshotId = gate?.takeSnapshot(navigationId, controlEpoch);
      if (!snapshotId) return { kind: "refused", reason: "navigationChanged" };
      return {
        kind: "sampled",
        sampledAt: 2,
        dialog: null,
        controls: {
          snapshotId,
          truncated: false,
          sampledAt: 2,
          elements: [
            {
              elementId: "e1",
              tag: "button",
              role: null,
              name: "Counter",
              text: "Count " + clicks.length,
              value: null,
              enabled: true,
              visible: true,
            },
          ],
        },
        unavailable: [],
      };
    },
    async operate(operation) {
      received.push(operation);
      if (!gate) throw Error("No gate");
      return gate.run(operation, {
        lookup: async () => ({ kind: "ready", value: null }),
        dispatch: async () => {
          clicks.push(operation.commandId);
          const held = slow.get(operation.commandId);
          held?.started();
          await held?.finish;
          return { effect: "completed", action: operation.action.kind, sampledAt: 3 };
        },
      });
    },
    wait: ({ wait, timeoutMs }) =>
      waits.register({
        wait,
        timeoutMs,
        install: async (sample) => {
          samplers.push(sample);
          listeners++;
          return () => {
            listeners--;
          };
        },
      }),
  };
  previews.registerHost(host, hostGeneration, runtime);
  const created = previews.create({
    threadId,
    host,
    hostGeneration,
    profile,
    owner: executor,
    title: "page",
    service: null,
    viewport: { width: 800, height: 600 },
  });
  const address = created.address;
  gate = new PreviewTabGate(address, {
    beforeDispatch: async (commandId) => {
      const barrier = barriers.get(commandId);
      barrier?.reached();
      await barrier?.release;
    },
  });
  const navigate = async (path: string) => {
    const navigationId = v.parse(PreviewNavigationIdSchema, crypto.randomUUID());
    const current = previews.read(address);
    if (!current) throw Error("Missing tab");
    await navigatePreview({
      previews,
      address,
      controlEpoch: current.control.epoch,
      requestedUrl: url(path),
      timeoutMs: 1_000,
      recheckService: async () => null,
      navigationId,
    });
    return navigationId;
  };
  const first = await navigate("/");
  const caller = { authorized: () => true };
  const ownsAsExecutor = (control: PreviewControl) =>
    control.owner.kind === "executor" && control.owner.attemptId === executor.attemptId;
  const sample = async (navigationId = first) => {
    const outcome = await readPreview({
      previews,
      payload: { address, navigationId, parts: ["controls"] },
      caller,
    });
    if (outcome.kind !== "observed" || !outcome.observation.controls)
      throw Error("Expected controls, got " + JSON.stringify(outcome));
    const element = outcome.observation.controls.elements[0];
    if (!element) throw Error("Missing the counter");
    return { observation: outcome.observation, counter: element.reference };
  };
  const click = (
    id: string,
    element: PreviewElementReference,
    overrides: Partial<PreviewAct> = {},
  ) =>
    actOnPreview({
      previews,
      operations,
      actor,
      commandId: command(id),
      payload: {
        address,
        navigationId: element.navigationId,
        controlEpoch: element.controlEpoch,
        action: { kind: "click", element },
        ...overrides,
      },
      owns: ownsAsExecutor,
      caller,
    });
  const barrier = (id: string) => {
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    barriers.set(id, { reached: reached.resolve, release: release.promise });
    return { reached: reached.promise, release: release.resolve };
  };
  const hold = (id: string) => {
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    slow.set(id, { started: started.resolve, finish: finish.promise });
    return { started: started.promise, finish: finish.resolve };
  };
  const human = () =>
    previews.takeControl(
      address,
      previews.read(address)?.control.epoch ?? epoch("1"),
      v.parse(DeviceIdSchema, "phone"),
      v.parse(ConnectionIdSchema, "phone-connection"),
    );
  const wait = (timeoutMs: number, navigationId = first, id: string = crypto.randomUUID()) => {
    const payload: PreviewWait = {
      commandId: command(id),
      address,
      navigationId,
      conditions: [
        { kind: "url", url: url("/") },
        { kind: "text", text: "Ready" },
      ],
      timeoutMs,
    };
    return waitForPreview({ previews, payload });
  };
  return {
    previews,
    operations,
    address,
    gate,
    waits,
    events,
    clicks,
    received,
    samplers,
    listeners: () => listeners,
    first,
    navigate,
    sample,
    click,
    barrier,
    hold,
    human,
    wait,
  };
}

test("taking and returning control invalidates the queued click", async () => {
  const page = await tab();
  const { counter } = await page.sample();
  const barrier = page.barrier("queued");
  const queued = page.click("queued", counter);
  await barrier.reached;

  expect(page.human()).toMatchObject({ kind: "changed", snapshot: { control: { epoch: "2" } } });
  const returned = page.previews.releaseControl(page.address, epoch("2"), executor);
  expect(returned?.control).toEqual({ epoch: epoch("3"), owner: executor });
  barrier.release();

  // The executor owns the tab again, yet the click was accepted under an epoch that has passed.
  expect(await queued).toEqual({
    kind: "refused",
    reason: "controlChanged",
    control: { epoch: epoch("3"), owner: executor },
  });
  expect(page.clicks).toEqual([]);
  expect(page.gate.dispatchCount("queued")).toBe(0);
  expect((await page.sample()).observation.controlEpoch).toBe(epoch("3"));
}, 30_000);

test("a replacement document cannot receive the old element action", async () => {
  const page = await tab();
  const { counter } = await page.sample();
  const second = await page.navigate("/second");

  expect(await page.click("old-navigation", counter)).toEqual({
    kind: "refused",
    reason: "navigationChanged",
  });
  // Naming the new navigation does not carry an element of the old document across.
  expect(await page.click("old-element", counter, { navigationId: second })).toEqual({
    kind: "refused",
    reason: "navigationChanged",
  });
  const fresh = await page.sample(second);
  page.gate.replaceDocument();
  // The page replaced its own document: same navigation, and the element went with the old one.
  expect(await page.click("replaced", fresh.counter)).toEqual({
    kind: "refused",
    reason: "snapshotChanged",
  });
  expect(page.clicks).toEqual([]);
}, 30_000);

test("host loss ends a wait without waiting for its timeout", async () => {
  const page = await tab();
  const pending = page.wait(600_000);
  await Bun.sleep(0);
  expect(page.listeners()).toBe(1);

  page.waits.hostLost();
  page.previews.removeHost(host, hostGeneration);
  const outcome = await pending;
  expect(outcome).toMatchObject({
    kind: "waited",
    result: { address: page.address, navigationId: page.first, outcome: "hostUnavailable" },
  });
  expect(page.listeners()).toBe(0);
  expect(page.events.at(-1)).toMatchObject({
    kind: "waitListenerRemoved",
    outcome: "hostUnavailable",
  });
  // The tab is known to be without a host, so a later wait answers at once as well.
  expect(await page.wait(600_000)).toMatchObject({ result: { outcome: "hostUnavailable" } });
}, 30_000);

test("a newer snapshot on the same navigation retires the earlier references", async () => {
  const page = await tab();
  const earlier = await page.sample();
  const later = await page.sample();
  expect(later.observation.controls?.snapshotId).not.toBe(earlier.observation.controls?.snapshotId);
  expect(later.counter.navigationId).toBe(earlier.counter.navigationId);

  expect(await page.click("stale", earlier.counter)).toEqual({
    kind: "refused",
    reason: "snapshotChanged",
  });
  expect(await page.click("current", later.counter)).toMatchObject({
    kind: "acted",
    result: { effect: "completed", action: "click" },
  });
  expect(page.clicks).toEqual(["current"]);
}, 30_000);

test("a repeated action ID reaches the page once and reads back the first outcome", async () => {
  const page = await tab();
  const { counter } = await page.sample();
  const held = page.hold("same");
  const first = page.click("same", counter);
  const second = page.click("same", counter);
  await held.started;
  held.finish();

  const outcome = await first;
  expect(outcome).toMatchObject({ kind: "acted", result: { effect: "completed" } });
  expect(await second).toBe(outcome);
  expect(await page.click("same", counter)).toBe(outcome);
  expect(page.clicks).toEqual(["same"]);
  expect(page.gate.dispatchCount("same")).toBe(1);
  // The same ID with another intent is a conflict, not a second action.
  expect(
    await page.click("same", counter, {
      action: { kind: "evaluate", expression: "document.title" },
    }),
  ).toEqual({ kind: "conflict" });
}, 30_000);

test("an action already dispatched finishes only against its own operation record", async () => {
  const page = await tab();
  const { counter } = await page.sample();
  const held = page.hold("sent");
  const sent = page.click("sent", counter);
  await held.started;
  expect(page.operations.state(actor, command("sent"))).toBe("dispatched");

  // The owner takes the tab while the click is already in the page.
  expect(page.human()).toMatchObject({ kind: "changed" });
  const operation = page.received[0];
  if (!operation) throw Error("The host received no operation");
  const completed = {
    kind: "dispatched" as const,
    result: { effect: "completed" as const, action: "click" as const, sampledAt: 9 },
  };
  expect(
    page.operations.settle({ ...operation, operationId: crypto.randomUUID() }, completed),
  ).toEqual({ kind: "foreign" });
  expect(
    page.operations.settle(
      { ...operation, address: { ...operation.address, tabId: crypto.randomUUID() as never } },
      completed,
    ),
  ).toEqual({ kind: "foreign" });
  expect(page.operations.state(actor, command("sent"))).toBe("dispatched");

  held.finish();
  expect(await sent).toMatchObject({ kind: "acted", result: { effect: "completed" } });
  expect(page.operations.state(actor, command("sent"))).toBe("settled");
  // A late second report of the same operation changes nothing.
  expect(page.operations.settle(operation, { kind: "refused", reason: "hostUnavailable" })).toEqual(
    { kind: "repeated", effect: { kind: "dispatched", result: expect.anything() } },
  );
  // Nothing else of the executor's reaches the page under the human's epoch.
  expect(await page.click("after", counter)).toMatchObject({
    kind: "refused",
    reason: "controlChanged",
    control: { epoch: "2", owner: { kind: "human" } },
  });
  expect(page.clicks).toEqual(["sent"]);
}, 30_000);

test("a wait answers only when every condition holds on its own navigation", async () => {
  const page = await tab();
  const satisfied = page.wait(600_000, page.first, "wait-1");
  await Bun.sleep(0);
  page.samplers[0]?.([true, false]);
  expect(page.events.at(-1)).toEqual({
    kind: "waitSample",
    commandId: "wait-1",
    vector: [true, false],
    listening: true,
    results: 0,
  });
  expect(page.listeners()).toBe(1);
  page.samplers[0]?.([true, true]);
  expect(await satisfied).toMatchObject({ result: { commandId: "wait-1", outcome: "satisfied" } });
  expect(page.listeners()).toBe(0);

  expect(await page.wait(20)).toMatchObject({ result: { outcome: "timedOut" } });
  expect(page.listeners()).toBe(0);

  const replaced = page.wait(600_000);
  await Bun.sleep(0);
  await page.navigate("/second");
  expect(await replaced).toMatchObject({
    result: { navigationId: page.first, outcome: "navigationChanged" },
  });
  expect(page.listeners()).toBe(0);
  // A wait that names a navigation the tab has left answers without installing anything.
  expect(await page.wait(600_000)).toMatchObject({ result: { outcome: "navigationChanged" } });
  expect(page.samplers).toHaveLength(3);
}, 30_000);

test("a caller that lost its authority at the dispatch point sends nothing", async () => {
  const page = await tab();
  const { counter } = await page.sample();
  let allowed = true;
  const barrier = page.barrier("revoked");
  const pending = actOnPreview({
    previews: page.previews,
    operations: page.operations,
    actor,
    commandId: command("revoked"),
    payload: {
      address: page.address,
      navigationId: counter.navigationId,
      controlEpoch: counter.controlEpoch,
      action: { kind: "click", element: counter },
    },
    owns: () => true,
    caller: { authorized: () => allowed },
  });
  await barrier.reached;
  allowed = false;
  barrier.release();
  expect(await pending).toEqual({ kind: "unauthorized" });
  expect(page.clicks).toEqual([]);
}, 30_000);

test("a dispatch whose first input shows the element cannot take the rest is refused, not done", async () => {
  const page = await tab();
  const { counter } = await page.sample();
  const operation: PreviewOperation = {
    actor,
    commandId: command("unfocusable"),
    operationId: crypto.randomUUID(),
    address: page.address,
    navigationId: counter.navigationId,
    controlEpoch: counter.controlEpoch,
    action: { kind: "type", element: counter, text: "Ada" },
    currentGrant: () => ({ kind: "granted" }),
    dispatched: () => {},
  };
  const sent: string[] = [];
  expect(
    await page.gate.run(operation, {
      lookup: async () => ({ kind: "ready", value: null }),
      dispatch: async () => {
        // The focus was sent and did not take, so the text is never sent after it.
        sent.push("focus");
        throw new PreviewDispatchRefused("elementUnavailable");
      },
    }),
  ).toEqual({ kind: "refused", reason: "elementUnavailable" });
  expect(sent).toEqual(["focus"]);
  expect(page.gate.dispatchCount("unfocusable")).toBe(1);
}, 30_000);
