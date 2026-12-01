import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import * as v from "valibot";
import {
  HostInstanceIdSchema,
  PreviewViewportSchema,
  type PreviewAddress,
  type PreviewHost,
  type PreviewTabSnapshot,
  type PreviewViewport,
} from "@kraka/protocol";
import type { PreviewLoadingHost, PreviewOperation } from "@kraka/environment";
import { previewHostObserver } from "./preview-host-observer";
import { TabOperator } from "./preview-operate";

type Pending = { resolve(value: unknown): void; reject(error: Error): void; timer: Timer };
type Target = { id: string; session: string; frame: string };

const responseSchema = v.object({
  id: v.number(),
  result: v.optional(v.record(v.string(), v.unknown())),
  error: v.optional(v.object({ message: v.string() })),
});
const targetSchema = v.object({ targetId: v.string() });
const attachedSchema = v.object({ sessionId: v.string() });
const viewportResultSchema = v.object({ width: v.number(), height: v.number() });
const evaluationSchema = v.object({ result: v.object({ value: v.optional(v.unknown()) }) });
const loadedUrlSchema = v.object({
  url: v.string(),
  title: v.string(),
  width: v.number(),
  height: v.number(),
  cookieMarker: v.nullable(v.string()),
  instanceMarker: v.string(),
});
const previewPageExpression =
  "JSON.stringify({url:location.href,title:document.title,width:innerWidth,height:innerHeight,cookieMarker:document.cookie.match(/(?:^|;\\s*)fixture=([^;]*)/)?.[1]??null,instanceMarker:document.querySelector('[data-instance]')?.getAttribute('data-instance')??''})";

function browserExecutable() {
  const configured = process.env.KRAKA_PREVIEW_CHROME;
  if (configured) return configured;
  const candidates =
    process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
      : process.platform === "win32"
        ? [
            join(
              process.env.PROGRAMFILES ?? "C:\\Program Files",
              "Google",
              "Chrome",
              "Application",
              "chrome.exe",
            ),
            join(
              process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)",
              "Google",
              "Chrome",
              "Application",
              "chrome.exe",
            ),
          ]
        : ["google-chrome", "chromium", "chromium-browser"];
  for (const candidate of candidates) {
    const executable =
      candidate.includes("/") || candidate.includes("\\") ? candidate : Bun.which(candidate);
    if (executable) return executable;
  }
  throw Error("No supported Chrome or Chromium executable is installed");
}

const devToolsStartupMs = 15_000;

/**
 * The browser announces its DevTools endpoint on its own error stream once it listens there.
 * That line is the one signal that cannot be missed, whenever this process gets to read it.
 */
async function devToolsEndpoint(browser: Bun.Subprocess<"ignore", "ignore", "pipe">) {
  const announced = Promise.withResolvers<string>();
  void (async () => {
    const decoder = new TextDecoder();
    let text = "";
    let found = false;
    // Reading continues after the announcement, so the browser never waits on a full pipe.
    for await (const chunk of browser.stderr) {
      if (found) continue;
      text += decoder.decode(chunk, { stream: true });
      // The line is complete only once its end has arrived.
      const endpoint = /DevTools listening on (ws:\/\/\S+)\r?\n/.exec(text)?.[1];
      if (endpoint) {
        found = true;
        announced.resolve(endpoint);
      } else text = text.slice(text.lastIndexOf("\n") + 1);
    }
    announced.reject(Error("Browser exited before DevTools became ready"));
  })().catch((error: unknown) => announced.reject(error));
  const timer = setTimeout(
    () => announced.reject(Error("Browser DevTools startup timed out")),
    devToolsStartupMs,
  );
  try {
    return v.parse(v.pipe(v.string(), v.url()), await announced.promise);
  } finally {
    clearTimeout(timer);
  }
}

const devToolsDisconnected = "Browser DevTools disconnected";
const devToolsAnswerMs = 10_000;
/** After it has been asked to close, the browser gets this long to exit before it is ended. */
const browserExitMs = 15_000;
/** The longest a browser can hold up its host's shutdown: the close request, then the exit. */
export const PREVIEW_BROWSER_SHUTDOWN_MS = devToolsAnswerMs + browserExitMs;

class DevToolsConnection {
  private readonly socket: WebSocket;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<(message: Record<string, unknown>) => void>();
  private sequence = 0;
  readonly ready: Promise<void>;

  constructor(endpoint: string) {
    this.socket = new WebSocket(endpoint);
    const opened = Promise.withResolvers<void>();
    this.ready = opened.promise;
    this.socket.addEventListener("open", () => opened.resolve(), { once: true });
    this.socket.addEventListener("error", () => opened.reject(Error(devToolsDisconnected)), {
      once: true,
    });
    this.socket.addEventListener("message", (event) => this.receive(event.data));
    this.socket.addEventListener("close", () => {
      this.rejectPending();
      for (const listener of this.closing) listener();
    });
  }

  private readonly closing = new Set<() => void>();
  onClose(listener: () => void) {
    this.closing.add(listener);
  }

  /** `answerMs` bounds the wait for the browser's answer. A navigation passes its own deadline. */
  async command(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    answerMs = devToolsAnswerMs,
  ) {
    await this.ready;
    return this.post(method, params, sessionId, answerMs);
  }

  /** Writes the command to an open socket before returning, so a caller can check and send in one turn. */
  post(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs = devToolsAnswerMs,
  ): Promise<unknown> {
    if (this.socket.readyState !== WebSocket.OPEN)
      return Promise.reject(Error(devToolsDisconnected));
    const id = ++this.sequence;
    const result = Promise.withResolvers<unknown>();
    const timer = setTimeout(() => {
      this.pending.delete(id);
      result.reject(Error(`Browser command timed out: ${method}`));
    }, timeoutMs);
    this.pending.set(id, { ...result, timer });
    this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return result.promise;
  }

  subscribe(listener: (message: Record<string, unknown>) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close() {
    this.socket.close();
    this.rejectPending();
  }

  private receive(raw: unknown) {
    if (typeof raw !== "string") return;
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw);
    } catch {
      return;
    }
    if (!decoded || typeof decoded !== "object") return;
    if ("id" in decoded) {
      const parsed = v.safeParse(responseSchema, decoded);
      if (!parsed.success) return;
      const pending = this.pending.get(parsed.output.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(parsed.output.id);
      if (parsed.output.error) pending.reject(Error(parsed.output.error.message));
      else pending.resolve(parsed.output.result ?? {});
      return;
    }
    const message = v.safeParse(v.record(v.string(), v.unknown()), decoded);
    if (!message.success) return;
    for (const listener of this.listeners) listener(message.output);
  }

  private rejectPending() {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(Error(devToolsDisconnected));
    }
    this.pending.clear();
  }
}

class PreviewBrowser implements PreviewLoadingHost {
  private readonly targets = new Map<string, Target>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly operators = new Map<string, TabOperator>();
  private gone = false;

  private constructor(
    private readonly child: Bun.Subprocess,
    private readonly connection: DevToolsConnection,
    readonly generation: string,
    private readonly exited: () => void,
  ) {
    // Whichever ends first, the process or its DevTools socket, the host is lost from then on.
    connection.onClose(() => this.lose());
    void child.exited.then(() => this.lose());
  }

  private lose() {
    if (this.gone) return;
    this.gone = true;
    for (const operator of this.operators.values()) operator.lost();
    this.operators.clear();
    // Its tabs are reported gone once the process itself has exited, not while it is still closing.
    void this.child.exited.then(() => this.exited());
  }

  kill() {
    this.child.kill();
  }

  static async launch(profileDirectory: string, generation: string, exited: () => void = () => {}) {
    await mkdir(profileDirectory, { recursive: true, mode: 0o700 });
    const args = [
      browserExecutable(),
      "--headless",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDirectory}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      // No crash handler stays behind holding the profile after the browser closes.
      "--disable-breakpad",
      "about:blank",
    ];
    if (process.platform === "linux" && process.getuid?.() === 0) args.splice(1, 0, "--no-sandbox");
    const child = Bun.spawn(args, { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
    try {
      const connection = new DevToolsConnection(await devToolsEndpoint(child));
      await connection.ready;
      const build = v.parse(
        v.object({ product: v.string() }),
        await connection.command("Browser.getVersion"),
      );
      const browser = new PreviewBrowser(child, connection, generation, exited);
      previewHostObserver.launched?.({
        hostGeneration: generation,
        product: build.product,
        kill: () => browser.kill(),
      });
      return browser;
    } catch (error) {
      child.kill();
      await child.exited;
      throw error;
    }
  }

  async open({ address }: { address: PreviewAddress; profile: PreviewTabSnapshot["profile"] }) {
    if (address.hostGeneration !== this.generation) throw Error("Stale browser generation");
    const targetResult = v.parse(
      targetSchema,
      await this.connection.command("Target.createTarget", { url: "about:blank" }),
    );
    const attached = v.parse(
      attachedSchema,
      await this.connection.command("Target.attachToTarget", {
        targetId: targetResult.targetId,
        flatten: true,
      }),
    );
    const target = { id: targetResult.targetId, session: attached.sessionId, frame: "" };
    this.targets.set(address.tabId, target);
    await this.connection.command("Page.enable", {}, target.session);
    await this.connection.command("Network.enable", {}, target.session);
    await this.connection.command(
      "Fetch.enable",
      { patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }] },
      target.session,
    );
    const frame = await this.connection.command("Page.getFrameTree", {}, target.session);
    const tree = v.parse(
      v.object({ frameTree: v.object({ frame: v.object({ id: v.string() }) }) }),
      frame,
    );
    target.frame = tree.frameTree.frame.id;
    // Console and dialog reports start before the first document, so none of its output is missed.
    await this.connection.command("Runtime.enable", {}, target.session);
    this.operators.set(
      address.tabId,
      new TabOperator(this.connection, target, address, () => this.capture({ address })),
    );
    const evaluation = v.parse(
      evaluationSchema,
      await this.connection.command(
        "Runtime.evaluate",
        {
          expression: "JSON.stringify({width:innerWidth,height:innerHeight})",
          returnByValue: true,
        },
        target.session,
      ),
    );
    const actual = v.parse(viewportResultSchema, JSON.parse(String(evaluation.result.value)));
    return {
      viewport: v.parse(PreviewViewportSchema, { width: actual.width, height: actual.height }),
    };
  }

  async navigate({
    address,
    navigationId,
    requestedUrl,
    timeoutMs,
    allowedOrigin,
  }: Parameters<PreviewLoadingHost["navigate"]>[0]) {
    return this.serial(address, async () => {
      const target = this.target(address);
      const expected = new URL(requestedUrl);
      const operator = this.operators.get(address.tabId);
      operator?.beginNavigation(navigationId);
      let invalidRedirect = false;
      let failure: "network" | "tlsRejected" | null = null;
      let committed = false;
      let loadEvent = false;
      let resolveLoad: (() => void) | undefined;
      let rejectLoad: ((error: Error) => void) | undefined;
      const loaded = new Promise<void>((resolve, reject) => {
        resolveLoad = resolve;
        rejectLoad = reject;
      });
      const loadFailure = loaded.then(
        () => null,
        (error: unknown) => error,
      );
      const unsubscribe = this.connection.subscribe((message) => {
        if (message.sessionId !== target.session) return;
        if (message.method === "Page.loadEventFired") {
          // A failed navigation also loads a page: the browser's own error page.
          loadEvent = true;
          if (committed) resolveLoad?.();
        }
        if (message.method === "Fetch.requestPaused" && message.params) {
          const params = message.params as {
            requestId?: string;
            request?: { url?: string };
            resourceType?: string;
            frameId?: string;
          };
          if (
            params.resourceType !== "Document" ||
            params.frameId !== target.frame ||
            !params.requestId ||
            !params.request?.url
          )
            return;
          try {
            const destination = new URL(params.request.url);
            if (
              !["http:", "https:"].includes(destination.protocol) ||
              destination.username ||
              destination.password ||
              (allowedOrigin !== null && destination.origin !== allowedOrigin)
            ) {
              invalidRedirect = true;
              rejectLoad?.(Error("Preview navigation left its authorized origin"));
              void this.connection.command(
                "Fetch.failRequest",
                { requestId: params.requestId, errorReason: "BlockedByClient" },
                target.session,
              );
            } else {
              void this.connection.command(
                "Fetch.continueRequest",
                { requestId: params.requestId },
                target.session,
              );
            }
          } catch {
            invalidRedirect = true;
            rejectLoad?.(Error("Invalid preview redirect"));
            void this.connection.command(
              "Fetch.failRequest",
              { requestId: params.requestId, errorReason: "BlockedByClient" },
              target.session,
            );
          }
        }
        if (message.method === "Network.loadingFailed" && message.params) {
          const params = message.params as { errorText?: string; canceled?: boolean };
          if (!params.canceled) {
            failure = params.errorText?.toLowerCase().includes("cert") ? "tlsRejected" : "network";
            rejectLoad?.(Error("Preview page failed to load"));
          }
        }
      });
      // One deadline covers the whole navigation, from the request to the page's load event.
      // Page.navigate itself answers only once the page starts to arrive, which a listener
      // that accepts the connection and then says nothing never lets happen.
      const deadline = setTimeout(
        () => rejectLoad?.(Error("Preview navigation timed out")),
        timeoutMs,
      );
      let hostGone = false;
      try {
        void this.connection
          .command("Page.navigate", { url: expected.href }, target.session, timeoutMs)
          .then(
            (answer) => {
              const { errorText } = v.parse(
                v.object({ errorText: v.optional(v.string()) }),
                answer,
              );
              if (!errorText) {
                committed = true;
                if (loadEvent) resolveLoad?.();
                return;
              }
              failure ??= errorText.toLowerCase().includes("cert") ? "tlsRejected" : "network";
              rejectLoad?.(Error("Preview page failed to load"));
            },
            (error: unknown) => {
              hostGone = error instanceof Error && error.message === devToolsDisconnected;
              rejectLoad?.(Error("Preview navigation received no answer"));
            },
          );
        if (await loadFailure) {
          // The result does not wait for the browser to confirm the stop. The tab's next
          // command follows this one on the same session, so the browser still sees them in order.
          void this.connection.command("Page.stopLoading", {}, target.session).catch(() => {});
          return {
            kind: "loadFailed" as const,
            reason: invalidRedirect
              ? ("network" as const)
              : (failure ?? (hostGone ? ("hostUnavailable" as const) : ("timeout" as const))),
            sampledAt: Date.now(),
          };
        }
        const evaluation = v.parse(
          evaluationSchema,
          await this.connection.command(
            "Runtime.evaluate",
            {
              expression: previewPageExpression,
              returnByValue: true,
            },
            target.session,
          ),
        );
        const page = v.parse(loadedUrlSchema, JSON.parse(String(evaluation.result.value)));
        return {
          kind: "success" as const,
          accessUrl: page.url,
          sampledAt: Date.now(),
          title: page.title || expected.href,
        };
      } catch {
        return {
          kind: "loadFailed" as const,
          reason: "hostUnavailable" as const,
          sampledAt: Date.now(),
        };
      } finally {
        clearTimeout(deadline);
        unsubscribe();
        operator?.endNavigation();
      }
    });
  }

  private operator(address: PreviewAddress) {
    this.target(address);
    const operator = this.operators.get(address.tabId);
    if (!operator) throw Error("Preview target is unavailable");
    return operator;
  }

  async read(input: Parameters<NonNullable<PreviewLoadingHost["read"]>>[0]) {
    return this.operator(input.address).read(input);
  }

  async operate(operation: PreviewOperation) {
    return this.operator(operation.address).operate(operation);
  }

  async wait(input: Parameters<NonNullable<PreviewLoadingHost["wait"]>>[0]) {
    return this.operator(input.wait.address).wait(input);
  }

  async resize({ address, viewport }: { address: PreviewAddress; viewport: PreviewViewport }) {
    return this.serial(address, () => this.resizeCurrent({ address, viewport }));
  }

  private async resizeCurrent({
    address,
    viewport,
  }: {
    address: PreviewAddress;
    viewport: PreviewViewport;
  }) {
    const target = this.target(address);
    const requested = v.parse(PreviewViewportSchema, viewport);
    await this.connection.command(
      "Emulation.setDeviceMetricsOverride",
      { width: requested.width, height: requested.height, deviceScaleFactor: 1, mobile: false },
      target.session,
    );
    const evaluation = v.parse(
      evaluationSchema,
      await this.connection.command(
        "Runtime.evaluate",
        {
          expression: "JSON.stringify({width:innerWidth,height:innerHeight})",
          returnByValue: true,
        },
        target.session,
      ),
    );
    const actual = v.parse(viewportResultSchema, JSON.parse(String(evaluation.result.value)));
    return v.parse(PreviewViewportSchema, { width: actual.width, height: actual.height });
  }

  /** A capture waits its turn behind a navigation or resize of the same tab. */
  async capture({ address }: { address: PreviewAddress }) {
    return this.serial(address, async () => {
      const target = this.target(address);
      const response = v.parse(
        v.object({ data: v.pipe(v.string(), v.minLength(1)) }),
        await this.connection.command(
          "Page.captureScreenshot",
          { format: "png", captureBeyondViewport: false },
          target.session,
        ),
      );
      return {
        bytes: new Uint8Array(Buffer.from(response.data, "base64")),
        sampledAt: Date.now(),
      };
    });
  }

  async inspect(address: PreviewAddress) {
    const target = this.target(address);
    const evaluation = v.parse(
      evaluationSchema,
      await this.connection.command(
        "Runtime.evaluate",
        {
          expression: previewPageExpression,
          returnByValue: true,
        },
        target.session,
      ),
    );
    return v.parse(loadedUrlSchema, JSON.parse(String(evaluation.result.value)));
  }

  async close(address: PreviewAddress) {
    const target = this.targets.get(address.tabId);
    if (!target) return;
    this.targets.delete(address.tabId);
    this.operators.get(address.tabId)?.lost();
    this.operators.delete(address.tabId);
    await this.connection.command("Target.closeTarget", { targetId: target.id });
  }

  async shutdown() {
    if (this.child.exitCode !== null) return;
    try {
      await this.connection.command("Browser.close");
    } catch {
      this.child.kill();
    }
    this.connection.close();
    // A browser that has answered may still take long to exit, or never do it.
    const ended = setTimeout(() => this.child.kill(), browserExitMs);
    try {
      await this.child.exited;
    } finally {
      clearTimeout(ended);
    }
  }

  private target(address: PreviewAddress) {
    if (address.hostGeneration !== this.generation) throw Error("Stale browser generation");
    const target = this.targets.get(address.tabId);
    if (!target) throw Error("Preview target is unavailable");
    return target;
  }

  private serial<T>(address: PreviewAddress, operation: () => Promise<T>): Promise<T> {
    const key = address.tabId;
    const previous = this.queues.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(operation);
    this.queues.set(key, next);
    return next.finally(() => {
      if (this.queues.get(key) === next) this.queues.delete(key);
    });
  }
}

export class PreviewHostManager {
  private readonly browsers = new Map<string, Promise<PreviewBrowser>>();
  private readonly generations = new Map<string, import("@kraka/protocol").HostInstanceId>();
  private closed = false;

  constructor(
    private readonly stateDirectory: string,
    private readonly register: (
      host: PreviewHost,
      generation: import("@kraka/protocol").HostInstanceId,
      runtime: PreviewLoadingHost,
      profileId: string,
    ) => void,
    private readonly remove: (
      host: PreviewHost,
      generation: import("@kraka/protocol").HostInstanceId,
      profileId: string,
    ) => void,
    /** Present only where a TLS listener can serve a private preview origin to a device. */
    readonly privateRoutes?: import("./private-preview-routes").PrivatePreviewRoutes,
  ) {}

  supports(host: PreviewHost) {
    return !this.closed && host.kind === "environmentBrowser";
  }

  runtime(host: PreviewHost, profileId = "default"): PreviewLoadingHost | null {
    if (!this.supports(host)) return null;
    let generation = this.generations.get(profileId);
    if (!generation) {
      generation = v.parse(HostInstanceIdSchema, crypto.randomUUID());
      this.generations.set(profileId, generation);
    }
    const runtime: PreviewLoadingHost = {
      open: async (input) => {
        this.rememberProfile(input.address, input.profile.profileId);
        try {
          return await (await this.browser(input.profile.profileId)).open(input);
        } catch (error) {
          this.profiles.delete(input.address.tabId);
          throw error;
        }
      },
      navigate: async (input) => {
        const profile = this.profileFor(input.address);
        return (await this.browser(profile)).navigate(input);
      },
      resize: async (input) => {
        const profile = this.profileFor(input.address);
        return (await this.browser(profile)).resize(input);
      },
      capture: async (input) => {
        const profile = this.profileFor(input.address);
        return (await this.browser(profile)).capture(input);
      },
      close: async (address) => {
        const profile = this.profileFor(address);
        try {
          await (await this.browser(profile)).close(address);
        } finally {
          this.profiles.delete(address.tabId);
        }
      },
      read: async (input) => (await this.browser(this.profileFor(input.address))).read(input),
      operate: async (operation) =>
        (await this.browser(this.profileFor(operation.address))).operate(operation),
      wait: async (input) => (await this.browser(this.profileFor(input.wait.address))).wait(input),
    };
    this.register(host, generation, runtime, profileId);
    return runtime;
  }

  async inspect(address: PreviewAddress, profileId: string) {
    return (await this.browser(profileId)).inspect(address);
  }

  private readonly profiles = new Map<string, string>();
  rememberProfile(address: PreviewAddress, profile: string) {
    this.profiles.set(address.tabId, profile);
  }
  private profileFor(address: PreviewAddress) {
    const profile = this.profiles.get(address.tabId);
    if (!profile) throw Error("Unknown preview profile");
    return profile;
  }

  async close() {
    this.closed = true;
    await this.privateRoutes?.close();
    for (const [profileId, generation] of this.generations)
      this.remove({ kind: "environmentBrowser" }, generation, profileId);
    const results = await Promise.allSettled(
      [...this.browsers.values()].map(async (browser) => (await browser).shutdown()),
    );
    this.browsers.clear();
    const errors = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (errors.length) throw new AggregateError(errors, "Preview browser shutdown failed");
  }

  private browser(profile: string) {
    if (this.closed) return Promise.reject(Error("Preview host is shutting down"));
    let pending = this.browsers.get(profile);
    if (!pending) {
      // A short name keeps the browser's own nested paths inside Windows path limits.
      const directoryName = createHash("sha256").update(profile).digest("hex").slice(0, 16);
      const directory = join(this.stateDirectory, "preview-profiles", directoryName);
      const generation =
        this.generations.get(profile) ?? v.parse(HostInstanceIdSchema, crypto.randomUUID());
      this.generations.set(profile, generation);
      pending = PreviewBrowser.launch(directory, generation, () =>
        this.lost(profile, generation, pending),
      ).catch((error: unknown) => {
        this.browsers.delete(profile);
        throw error;
      });
      this.browsers.set(profile, pending);
    }
    return pending;
  }

  /** A browser that exited on its own takes its generation with it. Its tabs report the host gone. */
  private lost(
    profile: string,
    generation: import("@kraka/protocol").HostInstanceId,
    browser: Promise<PreviewBrowser> | undefined,
  ) {
    if (this.closed) return;
    if (this.browsers.get(profile) === browser) this.browsers.delete(profile);
    if (this.generations.get(profile) === generation) this.generations.delete(profile);
    this.remove({ kind: "environmentBrowser" }, generation, profile);
    previewHostObserver.report?.({ kind: "hostExit", hostGeneration: generation });
  }
}
