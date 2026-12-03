import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAccessHost } from "../connection/access";
import { preflight } from "../connection/browser-listener";
import { listenIdentity } from "../connection/identity";
import { loadInterface } from "../connection/static-interface";
import { commandRunner, locateTailscale, TailscaleReach } from "./tailscale-reach";

const limit = 30_000;
const name = "studio.example-tailnet.ts.net";
const renamed = "laptop.example-tailnet.ts.net";
type StubState = {
  version: string;
  status: Record<string, unknown>;
  serve: {
    TCP?: Record<string, unknown>;
    Web?: Record<string, unknown>;
    AllowFunnel?: Record<string, boolean>;
  };
  denied: boolean;
  calls: string[];
};
const stubSource = (file: string) =>
  [
    `#!${process.execPath}`,
    'const fs = require("node:fs");',
    `const file = ${JSON.stringify(file)};`,
    'const state = JSON.parse(fs.readFileSync(file, "utf8"));',
    "const args = process.argv.slice(2);",
    'state.calls.push(args.join(" "));',
    'function out(text, code = 0, err = "") { fs.writeFileSync(file, JSON.stringify(state)); if (text) process.stdout.write(text); if (err) process.stderr.write(err); process.exit(code); }',
    'const denied = "Access denied: serve config denied\\n";',
    'if (args[0] === "version") out(args[1] === "--json" ? JSON.stringify({ majorMinorPatch: state.version, short: state.version, long: state.version + "-t0" }) : state.version + "\\n");',
    'if (args[0] === "status") out(JSON.stringify(state.status));',
    'if (args[0] === "serve" && args[1] === "status") state.denied ? out("", 1, denied) : out(JSON.stringify(state.serve));',
    'if (args[0] === "serve") {',
    '  if (state.denied) out("", 1, denied);',
    '  const port = args.find((a) => a.startsWith("--https=")).slice(8);',
    '  const host = state.status.Self.DNSName.replace(/\\.$/, "");',
    "  state.serve.TCP = state.serve.TCP || {}; state.serve.Web = state.serve.Web || {};",
    '  if (args[args.length - 1] === "off") { delete state.serve.TCP[port]; for (const k of Object.keys(state.serve.Web)) if (k.endsWith(":" + port)) delete state.serve.Web[k]; out(""); }',
    "  const target = args[args.length - 1];",
    "  state.serve.TCP[port] = { HTTPS: true };",
    '  state.serve.Web[host + ":" + port] = { Handlers: { "/": { Proxy: target } } };',
    '  out("Available within your tailnet:\\n\\nhttps://" + host + "\\n|-- / proxy " + target + "\\n\\nServe started and running in the background.\\nTo disable the proxy, run: tailscale serve --https=" + port + " off\\n");',
    "}",
    'out("", 1, "unknown command\\n");',
  ].join("\n");

const made: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const undo of made.splice(0).reverse()) await undo();
});

async function world(initial: Partial<StubState> = {}, installed = true) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-tailscale-")));
  made.push(() => rmSync(dir, { recursive: true, force: true }));
  const stateFile = join(dir, "tailscale-state.json");
  const binary = join(dir, "tailscale");
  const state: StubState = {
    version: "1.76.1",
    status: {
      BackendState: "Running",
      Self: { DNSName: `${name}.`, Online: true },
      CertDomains: [name],
      CurrentTailnet: { MagicDNSEnabled: true, MagicDNSSuffix: "example-tailnet.ts.net" },
    },
    serve: {},
    denied: false,
    calls: [],
    ...initial,
  };
  writeFileSync(stateFile, JSON.stringify(state));
  writeFileSync(binary, stubSource(stateFile));
  chmodSync(binary, 0o755);
  const site = join(dir, "site");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(site);
  writeFileSync(join(site, "index.html"), "<!doctype html><title>Kraka</title>");
  const host = await openAccessHost(join(dir, "state"), {
    present: async () => true,
    approve: async () => true,
  });
  host.port.confirmInstance = () => "proof";
  const listener = listenIdentity(host.port, 0, [], undefined, {
    binding: await preflight({ host: "127.0.0.1", port: 0 }),
    asset: "",
    interface: await loadInterface(site),
  });
  const reach = new TailscaleReach({
    store: host.store,
    locate: () => (installed ? binary : null),
    runner: (path) => commandRunner(path),
    openDoor: (origin) => listener.openReach(origin),
  });
  made.push(async () => {
    await listener.close();
    host.close();
  });
  return {
    host,
    listener,
    reach,
    read: () => JSON.parse(readFileSync(stateFile, "utf8")) as StubState,
    write(change: (state: StubState) => void) {
      const current = JSON.parse(readFileSync(stateFile, "utf8")) as StubState;
      change(current);
      writeFileSync(stateFile, JSON.stringify(current));
    },
  };
}

function servedPort(target: string) {
  return Number(new URL(target).port);
}

function upgradeStatus(port: number, origin: string) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  return new Promise<number>((resolve, reject) => {
    const req = request({
      host: "127.0.0.1",
      port,
      path: `/ws?nonce=${nonce}`,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        Origin: origin,
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString(
          "base64",
        ),
      },
    });
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve(res.statusCode ?? 0);
    });
    req.on("response", (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

test(
  "turning reach on publishes a loopback door through Serve to the tailnet, admitting only its exact origin",
  async () => {
    const w = await world();
    expect((await w.reach.refresh()).phase).toBe("off");
    const state = await w.reach.setEnabled(true);
    expect(state).toMatchObject({
      enabled: true,
      phase: "serving",
      version: "1.76.1",
      dnsName: name,
      origin: `https://${name}`,
      missing: [],
    });
    const served = w.host.store.hostSettings().served;
    if (!served) throw Error("Expected a recorded mapping");
    expect(served).toMatchObject({ dnsName: name, port: 443 });
    expect(w.read().calls).toContain(`serve --bg --https=443 ${served.target}`);
    expect(w.read().calls.some((call) => call.includes("funnel"))).toBe(false);
    const door = servedPort(served.target);
    expect(door).not.toBe(Number(new URL(w.listener.origin).port));
    expect(await upgradeStatus(door, `https://${name}`)).toBe(101);
    expect(await upgradeStatus(door, w.listener.origin)).toBe(403);
    expect(await upgradeStatus(door, `https://${name}.evil.example`)).toBe(403);
    expect(await upgradeStatus(Number(new URL(w.listener.origin).port), `https://${name}`)).toBe(
      403,
    );
    const page = await fetch(`http://127.0.0.1:${door}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain(
      `connect-src 'self' wss://${name}`,
    );
    const proof = `/instance/${"a".repeat(48)}`;
    expect((await fetch(`http://127.0.0.1:${door}${proof}`)).status).not.toBe(200);
    expect((await fetch(`${w.listener.origin}${proof}`)).status).toBe(200);
    expect((await w.reach.refresh()).phase).toBe("serving");
    expect(w.read().calls.filter((call) => call.startsWith("serve --bg")).length).toBe(1);
    await w.reach.close();
    expect(w.read().serve.Web).toEqual({});
    expect(w.host.store.hostSettings()).toMatchObject({ tailscaleReach: true, served: null });
    await expect(fetch(`http://127.0.0.1:${door}/`)).rejects.toThrow();
  },
  limit,
);

test(
  "a person's own Serve configuration is never replaced: 8443 is used, and with both ports taken reach is refused",
  async () => {
    const theirs = {
      TCP: { "443": { HTTPS: true }, "8443": { TCPForward: "127.0.0.1:22" } },
      Web: { [`${name}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } } },
    };
    const w = await world({ serve: structuredClone(theirs) });
    const refused = await w.reach.setEnabled(true);
    expect(refused).toMatchObject({ phase: "refused", origin: null });
    expect(refused.missing.map((m) => m.prerequisite)).toEqual(["freePort"]);
    expect(w.read().serve).toEqual(theirs);
    expect(
      w.read().calls.some((call) => call.startsWith("serve --bg") || call.endsWith(" off")),
    ).toBe(false);
    w.write((state) => {
      delete state.serve.TCP?.["8443"];
    });
    const serving = await w.reach.refresh();
    expect(serving).toMatchObject({ phase: "serving", origin: `https://${name}:8443` });
    expect(w.read().serve.Web?.[`${name}:443`]).toEqual(theirs.Web[`${name}:443`]);
    await w.reach.setEnabled(false);
    expect(w.read().serve.Web).toEqual({ [`${name}:443`]: theirs.Web[`${name}:443`] });
    expect(w.read().serve.TCP).toEqual({ "443": { HTTPS: true } });
  },
  limit,
);

test(
  "reach refuses a port with Funnel on, and names each missing prerequisite without touching Serve",
  async () => {
    const funnel = await world({
      serve: { TCP: { "443": { HTTPS: true } }, AllowFunnel: { [`${name}:8443`]: true } },
    });
    const refused = await funnel.reach.setEnabled(true);
    expect(refused.phase).toBe("refused");
    expect(refused.missing.map((m) => m.prerequisite)).toEqual(["noFunnel"]);
    expect(funnel.read().calls.some((call) => call.startsWith("serve --bg"))).toBe(false);
    const absent = await world({}, false);
    expect((await absent.reach.setEnabled(true)).missing.map((m) => m.prerequisite)).toEqual([
      "binary",
    ]);
    const login = await world({ status: { BackendState: "NeedsLogin" } });
    expect(await login.reach.setEnabled(true)).toMatchObject({
      phase: "unavailable",
      missing: [{ prerequisite: "login" }],
    });
    const certificates = await world();
    certificates.write((state) => {
      state.status.CertDomains = [];
    });
    expect((await certificates.reach.setEnabled(true)).missing.map((m) => m.prerequisite)).toEqual([
      "https",
    ]);
    expect(certificates.read().calls.some((call) => call.startsWith("serve"))).toBe(false);
    const denied = await world({ denied: true });
    expect(await denied.reach.setEnabled(true)).toMatchObject({
      phase: "refused",
      missing: [{ prerequisite: "servePermission" }],
    });
    const old = await world({ version: "1.50.0" });
    expect((await old.reach.setEnabled(true)).missing.map((m) => m.prerequisite)).toEqual([
      "binary",
    ]);
  },
  limit,
);

test(
  "a removed mapping is repaired, and a new tailnet name retires the old origin and its door",
  async () => {
    const w = await world();
    await w.reach.setEnabled(true);
    const first = w.host.store.hostSettings().served;
    if (!first) throw Error("Expected a mapping");
    w.write((state) => {
      state.serve = {};
    });
    expect((await w.reach.refresh()).phase).toBe("serving");
    expect(w.read().serve.Web?.[`${name}:443`]).toEqual({
      Handlers: { "/": { Proxy: first.target } },
    });
    const before = w.reach.revision();
    w.write((state) => {
      state.status.Self = { DNSName: `${renamed}.`, Online: true };
      state.status.CertDomains = [renamed];
    });
    const moved = await w.reach.refresh();
    expect(moved).toMatchObject({
      phase: "serving",
      origin: `https://${renamed}`,
      dnsName: renamed,
    });
    expect(w.reach.revision()).toBeGreaterThan(before);
    expect(w.host.store.hostSettings().retiredOrigins).toEqual([`https://${name}`]);
    const second = w.host.store.hostSettings().served;
    if (!second) throw Error("Expected a new mapping");
    expect(await upgradeStatus(servedPort(second.target), `https://${renamed}`)).toBe(101);
    expect(await upgradeStatus(servedPort(second.target), `https://${name}`)).toBe(403);
    await expect(fetch(`http://127.0.0.1:${servedPort(first.target)}/`)).rejects.toThrow();
  },
  limit,
);

test(
  "after tailscaled restarts with Serve emptied the mapping is restored, its page names the wss origin and another tailnet host is refused",
  async () => {
    const w = await world();
    await w.reach.setEnabled(true);
    w.write((state) => {
      state.status.BackendState = "Stopped";
      state.status.Self = { DNSName: `${name}.`, Online: false };
      state.serve = {};
    });
    expect((await w.reach.refresh()).phase).not.toBe("serving");
    w.write((state) => {
      state.status.BackendState = "Running";
      state.status.Self = { DNSName: `${name}.`, Online: true };
    });
    expect(await w.reach.refresh()).toMatchObject({ phase: "serving", origin: `https://${name}` });
    const served = w.host.store.hostSettings().served;
    if (!served) throw Error("Expected a restored mapping");
    expect(w.read().serve.Web?.[`${name}:443`]).toEqual({
      Handlers: { "/": { Proxy: served.target } },
    });
    const door = servedPort(served.target);
    const page = await fetch(`http://127.0.0.1:${door}/`);
    expect(page.status).toBe(200);
    const csp = page.headers.get("content-security-policy") ?? "";
    const connect = csp.split(";").find((part) => part.trim().startsWith("connect-src")) ?? "";
    expect(connect.trim().split(/\s+/)).toContain(`wss://${name}`);
    expect(await upgradeStatus(door, `https://${name}`)).toBe(101);
    expect(await upgradeStatus(door, `https://${renamed}`)).toBe(403);
    expect(await upgradeStatus(door, `http://${name}`)).toBe(403);
  },
  limit,
);

test(
  "the tailscale command is found on PATH or at the app's documented locations",
  () => {
    expect(
      locateTailscale(
        "darwin",
        "",
        (file) => file === "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
      ),
    ).toBe("/Applications/Tailscale.app/Contents/MacOS/Tailscale");
    expect(locateTailscale("linux", "", (file) => file === "/usr/bin/tailscale")).toBe(
      "/usr/bin/tailscale",
    );
    expect(locateTailscale("linux", "", () => false)).toBeNull();
  },
  limit,
);
