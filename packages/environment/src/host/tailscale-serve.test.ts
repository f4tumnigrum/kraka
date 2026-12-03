import { expect, test } from "bun:test";
import {
  funnelOpen,
  missingPrerequisites,
  parseServeConfig,
  parseTailscaleStatus,
  parseTailscaleVersion,
  planServe,
  serveArguments,
  servedByUs,
  tailscaleOrigin,
} from "./tailscale-serve";

const name = "studio.example-tailnet.ts.net";
const status = (fields: Record<string, unknown>) =>
  JSON.stringify({
    Version: "1.76.1-t1234",
    BackendState: "Running",
    Self: { DNSName: `${name}.`, HostName: "studio", Online: true },
    CertDomains: [name],
    MagicDNSSuffix: "example-tailnet.ts.net",
    CurrentTailnet: {
      Name: "someone@example.com",
      MagicDNSSuffix: "example-tailnet.ts.net",
      MagicDNSEnabled: true,
    },
    ...fields,
  });

test("status and version output read as the documented fields, with the trailing dot dropped", () => {
  expect(parseTailscaleStatus(status({}))).toEqual({
    backend: "Running",
    dnsName: name,
    magicDns: true,
    https: true,
  });
  expect(parseTailscaleStatus(status({ CertDomains: null }))?.https).toBe(false);
  expect(parseTailscaleStatus(status({ Self: { DNSName: "" } }))?.dnsName).toBeNull();
  expect(
    parseTailscaleStatus(status({ Self: { DNSName: "evil name/..ts.net." } }))?.dnsName,
  ).toBeNull();
  expect(parseTailscaleStatus("not json")).toBeNull();
  expect(parseTailscaleVersion('{"majorMinorPatch":"1.76.1","short":"1.76.1","long":"x"}')).toBe(
    "1.76.1",
  );
  expect(parseTailscaleVersion("1.50.0\n  tailscale commit: abc\n")).toBe("1.50.0");
});

test("each missing prerequisite names what was found and the next step", () => {
  const kinds = (found: Parameters<typeof missingPrerequisites>[0]) =>
    missingPrerequisites(found).map((m) => m.prerequisite);
  expect(kinds({ binary: false, version: null, status: null })).toEqual(["binary"]);
  expect(kinds({ binary: true, version: "1.50.2", status: null })).toEqual(["binary"]);
  expect(kinds({ binary: true, version: "1.76.1", status: null })).toEqual(["daemon"]);
  const read = (fields: Record<string, unknown>) => parseTailscaleStatus(status(fields));
  expect(
    kinds({ binary: true, version: "1.76.1", status: read({ BackendState: "NeedsLogin" }) }),
  ).toEqual(["login"]);
  expect(
    kinds({ binary: true, version: "1.76.1", status: read({ BackendState: "Stopped" }) }),
  ).toEqual(["daemon"]);
  expect(
    kinds({
      binary: true,
      version: "1.76.1",
      status: read({ CurrentTailnet: { MagicDNSEnabled: false } }),
    }),
  ).toEqual(["magicDns"]);
  expect(kinds({ binary: true, version: "1.76.1", status: read({ CertDomains: [] }) })).toEqual([
    "https",
  ]);
  expect(kinds({ binary: true, version: "1.76.1", status: read({}) })).toEqual([]);
  for (const item of missingPrerequisites({
    binary: true,
    version: "1.76.1",
    status: read({ CertDomains: [] }),
  }))
    expect(item.nextStep.length).toBeGreaterThan(0);
});

test("serve takes 443, then 8443, never a port someone else configured, and refuses when both are taken", () => {
  const target = "http://127.0.0.1:41000";
  const empty = parseServeConfig("{}");
  if (!empty) throw Error("Expected a config");
  expect(planServe(empty, name, target, null)).toEqual({ kind: "apply", port: 443 });
  const mine = parseServeConfig(
    JSON.stringify({
      TCP: { "443": { HTTPS: true } },
      Web: { [`${name}:443`]: { Handlers: { "/": { Proxy: target } } } },
    }),
  );
  if (!mine) throw Error("Expected a config");
  expect(planServe(mine, name, target, null)).toEqual({ kind: "present", port: 443 });
  expect(servedByUs(mine, { dnsName: name, port: 443, target })).toBe(true);
  expect(planServe(mine, name, "http://127.0.0.1:42000", target)).toEqual({
    kind: "apply",
    port: 443,
  });
  expect(planServe(mine, name, "http://127.0.0.1:42000", null)).toEqual({
    kind: "apply",
    port: 8443,
  });
  const theirs = parseServeConfig(
    JSON.stringify({
      TCP: { "443": { HTTPS: true }, "8443": { TCPForward: "127.0.0.1:22" } },
      Web: {
        [`${name}:443`]: {
          Handlers: { "/": { Proxy: target }, "/grafana": { Proxy: "http://127.0.0.1:3000" } },
        },
      },
    }),
  );
  if (!theirs) throw Error("Expected a config");
  expect(servedByUs(theirs, { dnsName: name, port: 443, target })).toBe(false);
  expect(planServe(theirs, name, target, target).kind).toBe("conflict");
  const foreground = parseServeConfig(
    JSON.stringify({
      Foreground: {
        session: {
          TCP: { "443": { HTTPS: true } },
          Web: { [`${name}:443`]: { Handlers: { "/": { Text: "hi" } } } },
        },
      },
    }),
  );
  if (!foreground) throw Error("Expected a config");
  expect(planServe(foreground, name, target, null)).toEqual({ kind: "apply", port: 8443 });
  expect(parseServeConfig("{ broken")).toBeNull();
  expect(parseServeConfig("")).not.toBeNull();
});

test("funnel is detected per host and port, and the commands never name funnel", () => {
  const view = parseServeConfig(
    JSON.stringify({ TCP: { "443": { HTTPS: true } }, AllowFunnel: { [`${name}:443`]: true } }),
  );
  if (!view) throw Error("Expected a config");
  expect(funnelOpen(view, name, 443)).toBe(true);
  expect(funnelOpen(view, name, 8443)).toBe(false);
  expect(serveArguments(443, "http://127.0.0.1:1", "on")).toEqual([
    "serve",
    "--bg",
    "--https=443",
    "http://127.0.0.1:1",
  ]);
  expect(serveArguments(8443, "http://127.0.0.1:1", "off")).toEqual([
    "serve",
    "--https=8443",
    "off",
  ]);
  expect(tailscaleOrigin(name, 443)).toBe(`https://${name}`);
  expect(tailscaleOrigin(name, 8443)).toBe(`https://${name}:8443`);
});
