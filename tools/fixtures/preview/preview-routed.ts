import { expect } from "bun:test";
import type { BrowserContext } from "playwright";
import * as v from "valibot";
import { PreviewNavigationIdSchema } from "@kraka/protocol";
import { accepted } from "../common/writer-fixture";
import { observationOf, type PreviewCase } from "../../live/dedicated/preview-fixture";

/**
 * The phone opens the environment's service in its own browser through the private preview origin.
 * `context` is the phone's browser. `decoy` is a different service on the phone's own loopback, on
 * the environment service's port. Without a second loopback the caller passes null and the decoy
 * checks are left out.
 */
export async function phoneLocalOpen({
  fixture,
  context,
  decoy,
  previewHost,
}: {
  fixture: PreviewCase;
  context: BrowserContext;
  decoy: {
    listen(port: number): Promise<unknown>;
    count(): Promise<number>;
    marker: string;
  } | null;
  previewHost: RegExp;
}) {
  const { executor, operator, service, threadId } = fixture;
  if (!operator?.deviceId || !service) throw Error("Missing phone-local case parts");
  const markerOf = (page: import("playwright").Page) =>
    page.locator("main").getAttribute("data-marker");
  const cookies = (page: import("playwright").Page) => page.evaluate<string>("document.cookie");
  const cookieOf = async (page: import("playwright").Page) =>
    /(?:^|;\s*)fixture=([^;]*)/.exec(await cookies(page))?.[1] ?? null;

  // The environment loads the service from its own loopback and keeps its own cookie.
  const environment = await fixture.openTab(
    service.url("/?cookie=environment-cookie"),
    service.port,
  );
  expect(environment.settled.navigation.kind).toBe("success");
  const address = environment.opened.address;
  await fixture.site.until(
    "the environment page's cookie",
    (event) => event.kind === "page" && event.cookie === "environment-cookie",
  );

  // The phone first watches the tab the environment loaded.
  const watch = await operator.watch(address);
  const watched = await operator.previews.until(
    (item) => item.kind === "frame" && item.frame.subscriptionId === watch.subscriptionId,
    0,
    30_000,
  );
  if (watched.kind !== "frame") throw Error("Expected the environment tab's first frame");

  let decoyMarker: string | null = null;
  let before = 0;
  if (decoy) {
    await decoy.listen(service.port);
    // The same port on the phone's own loopback is a different service.
    const local = await context.newPage();
    await local.goto(`http://127.0.0.1:${service.port}/`);
    decoyMarker = await markerOf(local);
    expect(decoyMarker).toBe(decoy.marker);
    await local.close();
    before = await decoy.count();
    expect(before).toBeGreaterThan(0);
  }

  const observed = observationOf(
    await operator.request("port.observe", { threadId }),
    service.port,
  );
  if (!observed.service) throw Error("The phone cannot read the verified service");
  const requestedUrl = service.url("/?cookie=phone-cookie");
  const since = fixture.observations.items.length;
  const opened = accepted(
    await operator.request("preview.open", {
      threadId,
      service: observed.service,
      requestedUrl,
      host: { kind: "deviceBrowser", deviceId: operator.deviceId },
    }),
    "previewOpened",
  );
  if (!opened.entryUrl) throw Error("The device-local open returned no entry");
  expect(opened.snapshot).toMatchObject({
    address: { host: { kind: "deviceBrowser", deviceId: operator.deviceId } },
    profile: { host: { kind: "deviceBrowser", deviceId: operator.deviceId } },
    control: { epoch: "1", owner: { kind: "unclaimed" } },
    navigation: { kind: "loading", requestedUrl },
  });
  const entry = new URL(opened.entryUrl);
  expect(entry.protocol).toBe("https:");
  expect(entry.hostname).toMatch(previewHost);
  expect(entry.origin).not.toBe(fixture.site.origin);

  // A new page in the phone's own profile loads the environment's service, not its own loopback.
  const page = await context.newPage();
  const response = await page.goto(opened.entryUrl);
  expect(response?.status()).toBe(200);
  const loaded = new URL(page.url());
  expect(loaded.origin).toBe(entry.origin);
  expect(loaded.pathname + loaded.search).toBe("/?cookie=phone-cookie");
  const environmentMarker = await markerOf(page);
  expect(environmentMarker).toBe("environment-service");
  const signal = await fixture.site.until(
    "the phone-loaded page's signal",
    (event) =>
      event.kind === "page" &&
      event.path === "/?cookie=phone-cookie" &&
      event.cookie === "phone-cookie",
    since,
  );
  expect(signal.marker).toBe("environment-service");
  const phoneCookie = await cookieOf(page);
  expect(phoneCookie).toBe("phone-cookie");
  // The page cannot read the credential that admits the phone to this origin.
  expect(await cookies(page)).not.toContain("kraka-preview");
  const after = decoy ? await decoy.count() : 0;
  expect(after).toBe(before);

  const tabs = accepted(await operator.request("preview.list", { threadId }), "previewList").tabs;
  const deviceTab = tabs.find((tab) => tab.address.tabId === opened.snapshot.address.tabId);
  expect(deviceTab).toMatchObject({
    address: opened.snapshot.address,
    navigation: { kind: "success", requestedUrl, accessUrl: loaded.href },
    control: { owner: { kind: "unclaimed" } },
  });
  // The original tab still resolves to the environment's host and profile.
  const original = tabs.find((tab) => tab.address.tabId === address.tabId);
  expect(original).toMatchObject({
    address,
    profile: environment.opened.profile,
    control: {
      owner: { kind: "executor", instanceId: executor.instanceId, attemptId: executor.attemptId },
    },
  });
  expect(original?.address.host).toEqual({ kind: "environmentBrowser" });

  // The executor can navigate its tab again, and that page still carries the environment's cookie.
  const navigationId = v.parse(PreviewNavigationIdSchema, crypto.randomUUID());
  const again = fixture.observations.items.length;
  accepted(
    await executor.callTool("preview.navigate", {
      address,
      controlEpoch: environment.settled.control.epoch,
      navigationId,
      requestedUrl: service.url("/again"),
    }),
    "actionAccepted",
  );
  const renavigated = await fixture.site.until(
    "the environment tab's second page",
    (event) => event.kind === "page" && event.path === "/again",
    again,
  );
  expect(renavigated.cookie).toBe("environment-cookie");
  const [environmentTab] = (await fixture.tabs()).filter(
    (tab) => tab.address.tabId === address.tabId,
  );
  expect(environmentTab?.navigation).toMatchObject({ kind: "success", navigationId });
  expect(await cookieOf(page)).toBe("phone-cookie");
  await page.close();
  const evidence = {
    environmentMarker,
    decoyMarker,
    decoyRequests: { before, after },
    phoneCookie,
    environmentCookie: renavigated.cookie,
    previewOrigin: entry.origin,
    controlOrigin: fixture.site.origin,
    originalTab: { host: original?.address.host, profile: original?.profile },
    phoneTab: { host: deviceTab?.address.host, profile: deviceTab?.profile },
  };
  console.log("Phone-local evidence " + JSON.stringify(evidence));
  return evidence;
}
