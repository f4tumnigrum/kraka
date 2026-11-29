import { afterEach, expect, test } from "bun:test";
import { request } from "node:https";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { DeviceIdSchema, PortServiceSchema, type PortService } from "@kraka/protocol";
import {
  PrivatePreviewRoutes,
  type PrivatePreviewDocument,
} from "../packages/daemon/src/private-preview-routes";
import { certificate } from "./fixtures/browser-cert";

const cleanup: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop();
}, 30000);

/** The private names do not resolve here, so dial loopback and present the name through SNI and Host. */
function get(url: string, ca: string, headers: Record<string, string> = {}) {
  const target = new URL(url);
  return new Promise<{ status: number; headers: Record<string, string | string[]>; body: string }>(
    (resolve, reject) => {
      const call = request(
        {
          host: "127.0.0.1",
          port: target.port,
          path: target.pathname + target.search,
          servername: target.hostname,
          headers: { host: target.host, ...headers },
          ca,
          agent: false,
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk) => chunks.push(chunk));
          response.on("end", () =>
            resolve({
              status: response.statusCode ?? 0,
              headers: response.headers as Record<string, string | string[]>,
              body: Buffer.concat(chunks).toString(),
            }),
          );
        },
      );
      call.on("error", reject);
      call.end();
    },
  );
}

async function fixture(san = "DNS:kraka.test,DNS:*.kraka.test", publishedHost = "kraka.test") {
  const dir = await mkdtemp(join(tmpdir(), "kraka-preview-route-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const leaf = await certificate(dir, "leaf", san);
  const seen: { path: string; cookie: string | null; origin: string | null }[] = [];
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(incoming) {
      const url = new URL(incoming.url);
      seen.push({
        path: url.pathname + url.search,
        cookie: incoming.headers.get("cookie"),
        origin: incoming.headers.get("origin"),
      });
      if (url.pathname === "/away")
        return new Response(null, { status: 302, headers: { location: "http://example.test/" } });
      if (url.pathname === "/moved")
        return new Response(null, { status: 302, headers: { location: "/landed?x=1" } });
      return new Response("<!doctype html><title>environment-service</title>environment-service", {
        headers: {
          "content-type": "text/html",
          "set-cookie": "fixture=device-cookie; Path=/; Domain=127.0.0.1",
        },
      });
    },
  });
  cleanup.push(() => upstream.stop(true));
  const routes = new PrivatePreviewRoutes({
    bindHost: "127.0.0.1",
    publishedHost,
    tls: { cert: await readFile(leaf.cert), key: await readFile(leaf.key) },
  });
  cleanup.push(() => routes.close());
  const service = v.parse(PortServiceSchema, {
    environmentId: "environment",
    environmentGeneration: crypto.randomUUID(),
    serviceId: "service",
    port: upstream.port,
    process: { pid: process.pid, startedAt: 1 },
    listeningAddress: { kind: "ipv4", address: "127.0.0.1" },
  });
  const state = { allowed: true, current: service as PortService | null };
  const documents: PrivatePreviewDocument[] = [];
  const open = (path = "/page?q=1") =>
    routes.open({
      service,
      deviceId: v.parse(DeviceIdSchema, "phone"),
      requestedUrl: `http://127.0.0.1:${upstream.port}${path}`,
      authorize: () => state.allowed,
      currentService: async () => state.current,
      onDocument: (result) => documents.push(result),
    });
  return { routes, service, state, documents, seen, open, ca: leaf.ca, upstream };
}

function credential(headers: Record<string, string | string[]>) {
  const [cookie] = [headers["set-cookie"] ?? []].flat();
  return cookie?.split(";")[0] ?? "";
}

test("a ticket admits one device session and the service never sees its credential", async () => {
  const f = await fixture();
  const opened = await f.open();
  if (opened.kind !== "opened") throw Error("Expected a private preview origin");
  const origin = new URL(opened.entry.origin);
  expect(origin.hostname).toMatch(/^p-[0-9a-f]{24}\.kraka\.test$/);
  const exchanged = await get(opened.entry.entryUrl, f.ca);
  expect(exchanged.status).toBe(303);
  expect(exchanged.headers.location).toBe("/page?q=1");
  expect(f.seen).toEqual([]);
  const cookie = credential(exchanged.headers);
  expect(cookie).toStartWith("__Host-kraka-preview=");
  expect((await get(opened.entry.entryUrl, f.ca)).status).toBe(403);
  expect((await get(`${opened.entry.origin}/page?q=1`, f.ca)).status).toBe(403);
  const page = await get(`${opened.entry.origin}/page?q=1`, f.ca, {
    cookie: `${cookie}; fixture=device-cookie`,
    origin: opened.entry.origin,
  });
  expect(page.status).toBe(200);
  expect(page.body).toContain("environment-service");
  expect(page.headers["set-cookie"]).toEqual(["fixture=device-cookie; Path=/"]);
  expect(f.seen).toEqual([
    {
      path: "/page?q=1",
      cookie: "fixture=device-cookie",
      origin: `http://127.0.0.1:${f.upstream.port}`,
    },
  ]);
  expect(f.documents).toEqual([
    {
      kind: "success",
      accessUrl: `${opened.entry.origin}/page?q=1`,
      title: "environment-service",
      sampledAt: expect.any(Number),
    },
  ]);
  const moved = await get(`${opened.entry.origin}/moved`, f.ca, { cookie });
  expect(moved.headers.location).toBe(`${opened.entry.origin}/landed?x=1`);
  expect((await get(`${opened.entry.origin}/away`, f.ca, { cookie })).status).toBe(502);
  f.state.allowed = false;
  expect((await get(`${opened.entry.origin}/page`, f.ca, { cookie })).status).toBe(403);
}, 30000);

test("a changed service closes its origin before any byte reaches the new process", async () => {
  const f = await fixture();
  const opened = await f.open();
  if (opened.kind !== "opened") throw Error("Expected a private preview origin");
  f.state.current = { ...f.service, process: { ...f.service.process, startedAt: 2 } };
  expect((await get(opened.entry.entryUrl, f.ca)).status).toBe(403);
  expect(f.seen).toEqual([]);
  expect(f.documents).toMatchObject([{ kind: "loadFailed", reason: "network" }]);
  f.state.current = f.service;
  const again = await f.open();
  if (again.kind !== "opened") throw Error("Expected a new private preview origin");
  expect((await get(again.entry.entryUrl, f.ca)).status).toBe(303);
}, 30000);

test("missing isolation or certificate coverage leaves nothing listening", async () => {
  const uncovered = await fixture("DNS:kraka.test");
  expect(await uncovered.open()).toEqual({ kind: "unavailable", reason: "tlsRejected" });
  const address = await fixture("IP:127.0.0.1", "127.0.0.1");
  expect(await address.open()).toEqual({ kind: "unavailable", reason: "isolation" });
  const revoked = await fixture();
  revoked.state.allowed = false;
  expect(await revoked.open()).toEqual({ kind: "unavailable", reason: "routing" });
}, 30000);
