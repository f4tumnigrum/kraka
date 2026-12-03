import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listenBrowserDaemon } from "./browser-daemon";
import { interfacePolicy, loadInterface } from "./static-interface";

const index = '<!doctype html><script type="module" src="/chunk-ab12cd34.js"></script>';
let root = "";
let build = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "kraka-interface-"));
  build = join(root, "web");
  await mkdir(join(build, "fonts", "@fontsource-variable", "inter", "files"), { recursive: true });
  await writeFile(join(build, "index.html"), index);
  await writeFile(join(build, "chunk-ab12cd34.js"), "export {};");
  await writeFile(join(build, "chunk-ab12cd34.js.map"), "{}");
  await writeFile(join(build, "chunk-hy8qz0vg.css"), "body{}");
  await writeFile(join(build, "highlight-worker.js"), "self.onmessage=null;");
  await writeFile(join(build, "notes.txt"), "not served");
  await writeFile(join(build, ".hidden.js"), "hidden");
  await writeFile(
    join(build, "fonts", "@fontsource-variable", "inter", "files", "inter-latin.woff2"),
    "font",
  );
  await writeFile(join(root, "secret.js"), "secret");
  await symlink(join(root, "secret.js"), join(build, "linked.js"));
}, 10_000);
afterAll(() => rm(root, { recursive: true, force: true }), 10_000);

describe("the built interface", () => {
  test("serves files with their content types, the strict policy and cache rules", async () => {
    const site = await loadInterface(build);
    if (!site) throw Error("Expected the interface");
    const page = await site("/", "ws://127.0.0.1:9", undefined);
    expect(page?.status).toBe(200);
    expect(new TextDecoder().decode(page?.body ?? undefined)).toBe(index);
    expect(page?.headers).toMatchObject({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": interfacePolicy("ws://127.0.0.1:9"),
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      "Cache-Control": "no-cache",
    });
    const types = async (path: string) => {
      const reply = await site(path, "ws://127.0.0.1:9", undefined);
      return reply && [reply.headers["Content-Type"], reply.headers["Cache-Control"]];
    };
    expect(await types("/chunk-ab12cd34.js")).toEqual([
      "text/javascript; charset=utf-8",
      "public, max-age=31536000, immutable",
    ]);
    expect(await types("/chunk-hy8qz0vg.css")).toEqual([
      "text/css; charset=utf-8",
      "public, max-age=31536000, immutable",
    ]);
    expect(await types("/highlight-worker.js")).toEqual([
      "text/javascript; charset=utf-8",
      "no-cache",
    ]);
    expect(await types("/fonts/@fontsource-variable/inter/files/inter-latin.woff2")).toEqual([
      "font/woff2",
      "no-cache",
    ]);
    const tag = page?.headers.ETag;
    const again = await site("/", "ws://127.0.0.1:9", tag);
    expect([again?.status, again?.body]).toEqual([304, null]);
  });

  test("the policy allows only its own origin and the same-origin socket", () => {
    const policy = interfacePolicy("wss://kraka.test:8443");
    const directives = new Map(
      policy.split("; ").map((part) => {
        const [name = "", ...values] = part.split(" ");
        return [name, values];
      }),
    );
    expect(directives.get("default-src")).toEqual(["'none'"]);
    expect(directives.get("script-src")).toEqual(["'self'"]);
    expect(directives.get("connect-src")).toEqual(["'self'", "wss://kraka.test:8443"]);
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(directives.get("base-uri")).toEqual(["'none'"]);
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toContain("*");
    expect(policy).not.toContain("http:");
    expect(policy).not.toContain("https:");
  });

  test("falls back to the page for client routes only", async () => {
    const site = await loadInterface(build);
    if (!site) throw Error("Expected the interface");
    const served = async (path: string) =>
      (await site(path, "ws://127.0.0.1:9", undefined))?.headers["Content-Type"] ?? null;
    for (const route of [
      "/",
      "/?x=1",
      "/new",
      "/new/prj_1",
      "/c/cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      "/settings",
      "/settings/appearance",
    ])
      expect([route, await served(route)]).toEqual([route, "text/html; charset=utf-8"]);
    for (const miss of [
      "/assets/missing.js",
      "/assets/browser-host.js",
      "/missing-ab12cd34.js",
      "/c",
      "/c/a/b",
      "/settings/a/b",
      "/ws",
      "/chunk-ab12cd34.js.map",
      "/notes.txt",
      "/.hidden.js",
      "/linked.js",
      "/../secret.js",
      "/%2e%2e/secret.js",
      "/fonts/..%2f..%2fsecret.js",
      "/fonts//@fontsource-variable/inter/files/inter-latin.woff2",
      "//chunk-ab12cd34.js",
      "\\chunk-ab12cd34.js",
    ])
      expect([miss, await served(miss)]).toEqual([miss, null]);
  });

  test("is absent without a built page", async () => {
    expect(await loadInterface(join(root, "missing"))).toBeNull();
    expect(await loadInterface(join(build, "fonts"))).toBeNull();
  });
});

type Answer = { status: number; headers: Record<string, string | string[] | undefined> };
function raw(origin: string, path: string, headers: Record<string, string> = {}) {
  const url = new URL(origin);
  return new Promise<Answer & { body: string }>((resolve, reject) => {
    const sent = request(
      { host: url.hostname, port: url.port, path, method: "GET", headers },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    sent.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve({ status: res.statusCode ?? 0, headers: res.headers, body: "" });
    });
    sent.on("error", reject);
    sent.end();
  });
}
const upgrade = (origin: string, from: string) =>
  raw(origin, `/ws?nonce=${Buffer.alloc(32, 7).toString("base64url")}`, {
    Connection: "Upgrade",
    Upgrade: "websocket",
    "Sec-WebSocket-Version": "13",
    "Sec-WebSocket-Key": Buffer.alloc(16, 1).toString("base64"),
    Origin: from,
  });

describe("the browser daemon", () => {
  test("serves the built interface same-origin and keeps origin admission", async () => {
    const state = join(root, "with-interface");
    const daemon = await listenBrowserDaemon(state, {
      host: "127.0.0.1",
      port: 0,
      interfaceDirectory: build,
    });
    try {
      const origin = daemon.ready.origin;
      const page = await raw(origin, "/settings/keys");
      expect(page.status).toBe(200);
      expect(page.body).toBe(index);
      expect(page.headers["content-security-policy"]).toBe(
        interfacePolicy(origin.replace("http", "ws")),
      );
      const host = await raw(origin, "/assets/browser-host.js");
      expect([host.status, host.headers["content-type"]]).toEqual([
        200,
        "text/javascript; charset=utf-8",
      ]);
      for (const miss of ["/assets/missing.js", "/../secret.js", "/linked.js", "/instance/x"])
        expect([miss, (await raw(origin, miss)).status]).toEqual([miss, 404]);
      expect((await raw(origin, "/ws")).status).toBe(403);
      expect((await upgrade(origin, "http://evil.test")).status).toBe(403);
      expect((await upgrade(origin, origin)).status).toBe(101);
    } finally {
      await daemon.shutdown();
    }
  }, 20_000);

  test("keeps the stub page without a build", async () => {
    const daemon = await listenBrowserDaemon(join(root, "without-interface"), {
      host: "127.0.0.1",
      port: 0,
    });
    try {
      const origin = daemon.ready.origin;
      const page = await raw(origin, "/");
      expect(page.status).toBe(200);
      expect(page.body).toContain("startBrowserPage");
      expect(page.headers["content-security-policy"]).toBeUndefined();
      expect((await raw(origin, "/settings/keys")).status).toBe(404);
    } finally {
      await daemon.shutdown();
    }
  }, 20_000);

  test("refuses to start on a named directory without a build", async () => {
    const started = listenBrowserDaemon(join(root, "named-missing"), {
      host: "127.0.0.1",
      port: 0,
      interfaceDirectory: join(root, "missing"),
    }).then(
      async (daemon) => {
        await daemon.shutdown();
        return "started";
      },
      (e: unknown) => String(e),
    );
    expect(await started).toContain("No built interface");
  }, 20_000);
});
