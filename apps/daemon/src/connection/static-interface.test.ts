import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repositoryRoot } from "../../../../tools/fixtures/shared/repository";
import { listenBrowserDaemon } from "./browser-daemon";
import { interfacePolicy, linkedConnectSources, loadInterface } from "./static-interface";

async function buildInterface(out: string) {
  const builder = join(repositoryRoot, "apps/web/build.ts");
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "-e",
      `const { buildWeb } = await import(${JSON.stringify(builder)}); await buildWeb(${JSON.stringify(out)});`,
    ],
    { cwd: repositoryRoot, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (code !== 0) throw Error(`The interface build failed: ${stderr}`);
  return out;
}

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
      "/settings/executors/replay",
      "/settings/machines/local",
      "/settings/machines/0b7e6f1d-2a40-4c3a-9c55-0d5c2b7e9a11",
      "/c/studio-1/cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      "/c/6f1d2a40-0b7e-4c3a-9c55-0d5c2b7e9a11/0b7e6f1d-2a40-4c3a-9c55-0d5c2b7e9a11",
      "/new/studio-1/prj_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      "/settings/studio-1/usage",
      "/settings/studio-1/devices",
      "/settings/studio-1/executors",
      "/settings/studio-1/executors/replay",
    ])
      expect([route, await served(route)]).toEqual([route, "text/html; charset=utf-8"]);
    for (const miss of [
      "/assets/missing.js",
      "/assets/browser-host.js",
      "/missing-ab12cd34.js",
      "/c",
      "/c/a/b",
      "/c/a/b/c",
      "/c/studio-1/cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ/x",
      "/c/local/cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      "/c/settings/cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      "/c/studio.1/cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      "/c/studio-1/cnv_01hzzzzzzzzzzzzzzzzzzzzzzz",
      "/c/studio-1/prj_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      "/new/studio-1/cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      "/new/studio-1/prj_01HZZZZZZZZZZZZZZZZZZZZZZZ/x",
      "/new/new/prj_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      "/settings/a/b",
      "/settings/studio-1/appearance",
      "/settings/studio-1/usage/x",
      "/settings/studio-1/devices/x",
      "/settings/local/usage",
      "/settings/usage/usage",
      "/settings/executors/a/b",
      "/settings/executors/..",
      "/settings/machines/a/b",
      "/settings/machines/..",
      `/c/${"a".repeat(129)}/cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ`,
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

  test("marks a name immutable only when it carries a build hash of eight base32 characters", async () => {
    const names = join(root, "names");
    await mkdir(names, { recursive: true });
    const cases = {
      "index.html": "no-cache",
      "chunk-abcdefgh.js": "public, max-age=31536000, immutable",
      "chunk-9sqtm8wc.js": "public, max-age=31536000, immutable",
      "liquid-glass-map-r4hn1974.svg": "public, max-age=31536000, immutable",
      "inter-latin-wght-normal-xy3vqp7m.woff2": "public, max-age=31536000, immutable",
      "chunk-abcdefgi.js": "no-cache",
      "chunk-abc1234.js": "no-cache",
      "chunk-ABCD1234.js": "no-cache",
      "highlight-worker.js": "no-cache",
      "highlight-workers1.js": "no-cache",
      "chunkabcdefgh.js": "no-cache",
    } as const;
    for (const name of Object.keys(cases)) await writeFile(join(names, name), "x");
    const site = await loadInterface(names);
    if (!site) throw Error("Expected the interface");
    for (const [name, cache] of Object.entries(cases))
      expect([
        name,
        (await site(`/${name}`, "ws://127.0.0.1:9", undefined))?.headers["Cache-Control"],
      ]).toEqual([name, cache]);
  });

  test("a real web build has its page and unhashed files revalidated and every hashed asset immutable", async () => {
    const out = await buildInterface(join(root, "real", "web"));
    const site = await loadInterface(out);
    if (!site) throw Error("Expected the built interface");
    const cache = async (path: string) =>
      (await site(path, "ws://127.0.0.1:9", undefined))?.headers["Cache-Control"];
    expect(await cache("/")).toBe("no-cache");
    expect(await cache("/index.html")).toBe("no-cache");
    const html = await readFile(join(out, "index.html"), "utf8");
    const referenced = Array.from(
      html.matchAll(/(?:src|href)="(\/[^"]+)"/g),
      ([, path]) => path ?? "",
    );
    expect(referenced.length).toBeGreaterThanOrEqual(2);
    for (const path of referenced)
      expect([path, await cache(path)]).toEqual([path, "public, max-age=31536000, immutable"]);
    const top = await readdir(out, { withFileTypes: true });
    const hashed = /-[0-9a-hjkmnp-tv-z]{8}\.[a-z0-9]+$/;
    for (const item of top.filter((entry) => entry.isFile() && !entry.name.endsWith(".map")))
      expect([item.name, await cache(`/${item.name}`)]).toEqual([
        item.name,
        hashed.test(item.name) && item.name !== "index.html"
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      ]);
    expect(await cache("/highlight-worker.js")).toBe("no-cache");
    const fonts = await readdir(join(out, "fonts"), { recursive: true, withFileTypes: true });
    const font = fonts.find((entry) => entry.isFile() && entry.name.endsWith(".woff2"));
    if (!font) throw Error("Expected a copied font");
    const fontPath = join(font.parentPath, font.name).slice(out.length);
    expect(await cache(fontPath)).toBe("no-cache");
  }, 120_000);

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

  test("lets the page reach its own tailnet while serving it and the origins the owner linked", async () => {
    const linked = "https://other.example:8443";
    const daemon = await listenBrowserDaemon(join(root, "linked-origins"), {
      host: "127.0.0.1",
      port: 0,
      interfaceDirectory: build,
      linkedOrigins: [linked],
    });
    try {
      const origin = daemon.ready.origin;
      const page = await raw(origin, "/");
      expect(page.headers["content-security-policy"]).toBe(
        interfacePolicy(origin.replace("http", "ws"), [linked, "wss://other.example:8443"]),
      );
      expect(page.headers["content-security-policy"]).toContain(
        `connect-src 'self' ${origin.replace("http", "ws")} ${linked} wss://other.example:8443;`,
      );
    } finally {
      await daemon.shutdown();
    }
    expect(
      linkedConnectSources({ phase: "serving", dnsName: "studio.tail1234.ts.net" }, []),
    ).toEqual(["https://*.tail1234.ts.net:*", "wss://*.tail1234.ts.net:*"]);
    for (const phase of ["ready", "off", "failed"])
      expect(linkedConnectSources({ phase, dnsName: "studio.tail1234.ts.net" }, [])).toEqual([]);
    for (const dnsName of ["studio.example.com", "ts.net", "a.b.tail.ts.net", null])
      expect(linkedConnectSources({ phase: "serving", dnsName }, [])).toEqual([]);
    for (const bad of [
      "http://other.example",
      "https://other.example/",
      "https://*.example",
      "https://localhost:8443",
      "https://OTHER.example",
      "wss://other.example",
    ])
      expect(() => linkedConnectSources(null, [bad])).toThrow("one exact HTTPS origin");
    const refused = await listenBrowserDaemon(join(root, "linked-refused"), {
      host: "127.0.0.1",
      port: 0,
      linkedOrigins: ["http://other.example"],
    }).then(
      async (started) => {
        await started.shutdown();
        return "started";
      },
      (e: unknown) => String(e),
    );
    expect(refused).toContain("one exact HTTPS origin");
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
