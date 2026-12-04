import { expect, test } from "bun:test";
import {
  admitBusinessUpgrade,
  businessSocketTarget,
  canonicalHttpOrigin,
  checkBusinessUpgrade,
  exactLinkedOrigin,
} from "./origins";
const nonce = "A".repeat(43),
  endpoint = `/ws?nonce=${nonce}`;
test("upgrades require the raw nonce and an exact origin, with no configuration before authentication", () => {
  const allowed = ["https://EXAMPLE.test:443", "http://[::1]:80", "https://localhost"];
  for (const origin of [[], ["https://example.test"], ["http://[0:0:0:0:0:0:0:1]"]])
    expect(checkBusinessUpgrade(endpoint, origin, allowed, URL).kind).toBe("helloOnly");
  for (const origin of [
    ["null"],
    ["https://example.test."],
    ["https://example.test/"],
    ["https://example.test:444"],
    ["https://example.test", "https://example.test"],
    ["https://reader@localhost"],
    ["https://*.test"],
  ])
    expect(checkBusinessUpgrade(endpoint, origin, allowed, URL)).toEqual({
      kind: "reject",
      status: 403,
    });
  for (const target of [
    "/ws",
    "/ws?nonce=",
    `${endpoint}&extra=1`,
    `${endpoint}&nonce=${nonce}`,
    `${endpoint}?`,
    endpoint.replace("nonce", "%6Eonce"),
    `${endpoint}=`,
  ])
    expect(checkBusinessUpgrade(target, ["null"], allowed, URL)).toEqual({
      kind: "reject",
      status: 400,
    });
  expect(checkBusinessUpgrade(`/replay?nonce=${nonce}`, [], allowed, URL)).toEqual({
    kind: "reject",
    status: 404,
  });
  expect(canonicalHttpOrigin("HTTPS://EXAMPLE.TEST.:443/", URL)).toBe("https://example.test.");
});
test("a foreign HTTPS page is classified for invite or binding checks, everything else keeps its old answer", () => {
  const allowed = ["http://127.0.0.1:4100", "https://studio.tail1234.ts.net"];
  const invite = "0c6f5c1e-8a8e-4c1b-9d0e-2f3a4b5c6d7e";
  const withInvite = `${endpoint}&invite=${invite}`;
  const page = "https://laptop.tail1234.ts.net";
  expect(admitBusinessUpgrade(endpoint, [page], allowed, URL)).toEqual({
    kind: "linked",
    nonce,
    origin: page,
    inviteId: null,
  });
  expect(admitBusinessUpgrade(withInvite, [page], allowed, URL)).toEqual({
    kind: "linked",
    nonce,
    origin: page,
    inviteId: invite,
  });
  expect(businessSocketTarget(nonce, invite)).toBe(withInvite);
  expect(businessSocketTarget(nonce)).toBe(endpoint);
  for (const origin of [[], ["http://127.0.0.1:4100"], ["https://studio.tail1234.ts.net"]])
    expect(admitBusinessUpgrade(withInvite, origin, allowed, URL)).toEqual({
      kind: "reject",
      status: 400,
    });
  for (const origin of [
    "http://laptop.example",
    "https://localhost:8443",
    "https://app.localhost",
    "https://127.0.0.1:8443",
    "https://[::1]:8443",
    "https://LAPTOP.tail1234.ts.net",
    "https://laptop.tail1234.ts.net:443",
    "https://laptop.tail1234.ts.net.",
    "https://laptop.tail1234.ts.net/",
    "null",
  ])
    for (const target of [endpoint, withInvite])
      expect([origin, admitBusinessUpgrade(target, [origin], allowed, URL)]).toEqual([
        origin,
        { kind: "reject", status: 403 },
      ]);
  for (const target of [
    `${endpoint}&invite=`,
    `${endpoint}&invite=${invite.toUpperCase()}`,
    `${endpoint}&invite=${invite}&invite=${invite}`,
    `${endpoint}&invite=../${invite}`,
    `/ws?invite=${invite}&nonce=${nonce}`,
  ])
    expect(admitBusinessUpgrade(target, [page], allowed, URL)).toEqual({
      kind: "reject",
      status: 400,
    });
  expect(checkBusinessUpgrade(endpoint, [page], allowed, URL)).toEqual({
    kind: "reject",
    status: 403,
  });
  expect(checkBusinessUpgrade(withInvite, [page], allowed, URL)).toEqual({
    kind: "reject",
    status: 403,
  });
  expect(exactLinkedOrigin(page, URL)).toBe(page);
  expect(exactLinkedOrigin("https://192.168.1.4:8443", URL)).toBe("https://192.168.1.4:8443");
});
