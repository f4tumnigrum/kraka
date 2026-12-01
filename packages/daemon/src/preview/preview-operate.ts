import * as v from "valibot";
import {
  PREVIEW_LIMITS,
  PreviewWaitResultSchema,
  type PreviewAddress,
  type PreviewActionResult,
  type PreviewDiagnostic,
  type PreviewDialog,
  type PreviewWait,
} from "@kraka/protocol";
import {
  PreviewDispatchRefused,
  PreviewTabGate,
  PreviewWaits,
  type PreviewHostEffect,
  type PreviewHostSample,
  type PreviewOperatingHost,
  type PreviewOperation,
  type PreviewRefusalReason,
} from "@kraka/environment";
import { previewHostObserver } from "./preview-host-observer";

/** The part of the DevTools connection a tab's operations use. */
export type DevToolsChannel = {
  command(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown>;
  /** Writes the command to the socket before returning. */
  post(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    timeoutMs?: number,
  ): Promise<unknown>;
  subscribe(listener: (message: Record<string, unknown>) => void): () => void;
};

/** Page scripts cannot see this world, its snapshot or its wait binding. */
const world = "kraka-preview";
const binding = "krakaPreviewWait";
/** A dispatched input may wait on a person, for instance behind a page dialog. */
const dispatchTimeoutMs = 120_000;
type Step<T> = { kind: "ready"; value: T } | { kind: "refused"; reason: PreviewRefusalReason };
const refused = (reason: PreviewRefusalReason) => ({ kind: "refused" as const, reason });
const ready = <T>(value: T) => ({ kind: "ready" as const, value });

const remoteSchema = v.object({
  result: v.object({
    type: v.string(),
    subtype: v.optional(v.string()),
    value: v.optional(v.unknown()),
    objectId: v.optional(v.string()),
    description: v.optional(v.string()),
  }),
  exceptionDetails: v.optional(
    v.object({
      text: v.optional(v.string()),
      exception: v.optional(
        v.object({
          className: v.optional(v.string()),
          description: v.optional(v.string()),
        }),
      ),
    }),
  ),
});
const pointSchema = v.object({ x: v.number(), y: v.number() });
const elementSchema = v.object({
  elementId: v.string(),
  tag: v.string(),
  role: v.nullable(v.string()),
  name: v.string(),
  text: v.string(),
  value: v.nullable(v.string()),
  enabled: v.boolean(),
  visible: v.boolean(),
});
const textSchema = v.object({ value: v.string(), truncated: v.boolean() });
const consoleSchema = v.object({
  type: v.string(),
  args: v.array(
    v.object({
      type: v.string(),
      value: v.optional(v.unknown()),
      description: v.optional(v.string()),
    }),
  ),
  timestamp: v.number(),
});
const exceptionSchema = v.object({
  timestamp: v.number(),
  exceptionDetails: v.object({
    text: v.optional(v.string()),
    exception: v.optional(v.object({ description: v.optional(v.string()) })),
  }),
});
const frameSchema = v.object({
  frame: v.object({ id: v.string(), parentId: v.optional(v.string()), url: v.string() }),
});
const dialogSchema = v.object({
  message: v.string(),
  type: v.picklist(["alert", "confirm", "prompt", "beforeunload"]),
  defaultPrompt: v.optional(v.string()),
});
const bindingSchema = v.object({ name: v.string(), payload: v.string() });
const sampleSchema = v.object({ id: v.string(), vector: v.array(v.boolean()) });

const textExpression = `(() => {
  const all = document.body ? String(document.body.innerText) : "";
  const limit = ${PREVIEW_LIMITS.maxSampledTextLength};
  return JSON.stringify({ value: all.slice(0, limit), truncated: all.length > limit });
})()`;
const snapshotFunction = `(id, limit) => {
  const selector = 'h1,h2,h3,h4,h5,h6,a[href],button,input,select,textarea,summary,[role],[draggable="true"],[contenteditable=""],[contenteditable="true"],[tabindex],[aria-label]';
  const all = document.querySelectorAll(selector);
  const found = [...all].slice(0, limit);
  globalThis.__krakaSnapshot = { id, elements: found };
  const label = (el) =>
    el.getAttribute("aria-label") ||
    (el.labels && el.labels[0] && el.labels[0].innerText) ||
    el.getAttribute("alt") ||
    el.getAttribute("title") ||
    el.getAttribute("placeholder") ||
    el.id ||
    "";
  return JSON.stringify({
    truncated: all.length > found.length,
    elements: found.map((el, index) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        elementId: "e" + (index + 1),
        tag: el.localName,
        role: el.getAttribute("role"),
        name: String(label(el)).slice(0, 200),
        text: String(el.innerText ?? el.textContent ?? "").trim().slice(0, 200),
        value: "value" in el && typeof el.value === "string" ? el.value : null,
        enabled: !el.disabled,
        visible:
          box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none",
      };
    }),
  });
}`;
const pointFunction = `function () {
  if (!this.isConnected) return null;
  this.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const box = this.getBoundingClientRect();
  if (!(box.width > 0 && box.height > 0)) return null;
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}`;
const focusFunction = `function () {
  this.focus();
  return this.isConnected && this.getRootNode().activeElement === this;
}`;
const selectableFunction = `function (values) {
  if (!this.isConnected || this.localName !== "select") return false;
  const known = [...this.options].map((option) => option.value);
  return values.every((value) => known.includes(value)) && (this.multiple || values.length === 1);
}`;
const selectFunction = `function (values) {
  for (const option of this.options) option.selected = values.includes(option.value);
  this.dispatchEvent(new Event("input", { bubbles: true }));
  this.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}`;
const waitFunction = `(id, conditions, binding) => {
  const state = (condition) => {
    const el = document.querySelector(condition.selector);
    if (condition.state === "attached") return !!el;
    if (condition.state === "detached") return !el;
    let shown = false;
    if (el) {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      shown = box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    }
    return condition.state === "visible" ? shown : !shown;
  };
  const check = () =>
    conditions.map((condition) =>
      condition.kind === "url"
        ? location.href === new URL(condition.url).href
        : condition.kind === "text"
          ? (document.body ? String(document.body.innerText) : "").includes(condition.text)
          : state(condition),
    );
  const emit = () => globalThis[binding](JSON.stringify({ id, vector: check() }));
  const observer = new MutationObserver(emit);
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const events = ["hashchange", "popstate", "load", "transitionend", "animationend"];
  for (const type of events) addEventListener(type, emit);
  (globalThis.__krakaWaits ??= new Map()).set(id, () => {
    observer.disconnect();
    for (const type of events) removeEventListener(type, emit);
    globalThis.__krakaWaits.delete(id);
  });
  emit();
}`;

function pngSize(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 24 || view.getUint32(12) !== 0x49484452) throw Error("Not a PNG capture");
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** One tab's page operations over its DevTools session. */
export class TabOperator implements PreviewOperatingHost {
  readonly gate: PreviewTabGate;
  private readonly waits = new PreviewWaits((event) => previewHostObserver.report?.(event));
  private readonly diagnostics: PreviewDiagnostic[] = [];
  private readonly samplers = new Map<string, (vector: readonly boolean[]) => void>();
  private readonly unsubscribe: () => void;
  private dialog: PreviewDialog | null = null;
  private context: Promise<number> | null = null;
  private bound: Promise<unknown> | null = null;
  /** This host started a navigation whose document has not committed yet. */
  private expecting = false;
  private reading: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly channel: DevToolsChannel,
    private readonly target: { session: string; frame: string },
    private readonly address: PreviewAddress,
    private readonly capture: () => Promise<{ bytes: Uint8Array; sampledAt: number }>,
  ) {
    this.gate = new PreviewTabGate(address, {
      beforeDispatch: (commandId) => previewHostObserver.beforeDispatch?.(commandId),
    });
    this.unsubscribe = channel.subscribe((message) => this.observe(message));
  }

  /** The host is about to load this navigation's document. Earlier elements and waits end here. */
  beginNavigation(navigationId: Parameters<PreviewTabGate["beginNavigation"]>[0]) {
    this.gate.beginNavigation(navigationId);
    this.expecting = true;
    this.context = null;
    this.waits.navigationChanged();
  }

  endNavigation() {
    this.expecting = false;
  }

  /** The browser or the tab is gone. Waits end now and nothing queued can still dispatch. */
  lost() {
    this.gate.invalidate();
    this.waits.hostLost();
    this.unsubscribe();
  }

  private note(type: PreviewDiagnostic["type"], text: string, sampledAt: number) {
    this.diagnostics.push({ type, text, sampledAt: Math.max(0, Math.round(sampledAt)) });
    if (this.diagnostics.length > PREVIEW_LIMITS.maxDiagnostics) this.diagnostics.shift();
  }

  private observe(message: Record<string, unknown>) {
    if (message.sessionId !== this.target.session) return;
    switch (message.method) {
      case "Runtime.consoleAPICalled": {
        const event = v.safeParse(consoleSchema, message.params);
        if (!event.success) return;
        const text = event.output.args
          .map((arg) =>
            arg.value !== undefined ? String(arg.value) : (arg.description ?? arg.type),
          )
          .join(" ");
        this.note("console", text, event.output.timestamp);
        return;
      }
      case "Runtime.exceptionThrown": {
        const event = v.safeParse(exceptionSchema, message.params);
        if (!event.success) return;
        const details = event.output.exceptionDetails;
        this.note(
          "exception",
          details.exception?.description ?? details.text ?? "Uncaught exception",
          event.output.timestamp,
        );
        return;
      }
      case "Page.frameNavigated": {
        const event = v.safeParse(frameSchema, message.params);
        if (
          !event.success ||
          event.output.frame.parentId ||
          event.output.frame.id !== this.target.frame
        )
          return;
        this.note("navigation", event.output.frame.url, Date.now());
        this.context = null;
        if (this.expecting) this.expecting = false;
        else {
          // The page replaced its own document, so its elements and listeners went with it.
          this.gate.replaceDocument();
          this.waits.navigationChanged();
        }
        return;
      }
      case "Runtime.executionContextsCleared":
        this.context = null;
        return;
      case "Page.javascriptDialogOpening": {
        const event = v.safeParse(dialogSchema, message.params);
        if (!event.success) return;
        this.dialog = {
          dialogId: crypto.randomUUID(),
          type: event.output.type,
          message: event.output.message,
          defaultPrompt: event.output.defaultPrompt ?? "",
          openedAt: Date.now(),
        };
        this.note("dialog", event.output.message, this.dialog.openedAt);
        previewHostObserver.report?.({
          kind: "dialogOpen",
          tabId: this.address.tabId,
          dialogId: this.dialog.dialogId,
          message: this.dialog.message,
        });
        return;
      }
      case "Page.javascriptDialogClosed":
        this.dialog = null;
        return;
      case "Runtime.bindingCalled": {
        const event = v.safeParse(bindingSchema, message.params);
        if (!event.success || event.output.name !== binding) return;
        let sample: v.InferOutput<typeof sampleSchema>;
        try {
          sample = v.parse(sampleSchema, JSON.parse(event.output.payload));
        } catch {
          return;
        }
        this.samplers.get(sample.id)?.(sample.vector);
        return;
      }
    }
  }

  /** The isolated world of the current document, created on first use after each navigation. */
  private isolated() {
    if (this.context) return this.context;
    const created = (async () => {
      const session = this.target.session;
      if (!this.bound)
        this.bound = this.channel.command(
          "Runtime.addBinding",
          { name: binding, executionContextName: world },
          session,
        );
      await this.bound;
      const result = v.parse(
        v.object({ executionContextId: v.number() }),
        await this.channel.command(
          "Page.createIsolatedWorld",
          { frameId: this.target.frame, worldName: world },
          session,
        ),
      );
      return result.executionContextId;
    })();
    this.context = created;
    created.catch(() => {
      if (this.context === created) this.context = null;
    });
    return created;
  }

  /** Evaluates in the isolated world. A context that a navigation just replaced gets one more try. */
  private async inWorld(expression: string, byValue: boolean) {
    for (let attempt = 0; ; attempt++) {
      const pending = this.isolated();
      try {
        const contextId = await pending;
        const reply = v.parse(
          remoteSchema,
          await this.channel.command(
            "Runtime.evaluate",
            { expression, contextId, returnByValue: byValue },
            this.target.session,
          ),
        );
        if (reply.exceptionDetails) throw Error("Preview page sample failed");
        return reply.result;
      } catch (error) {
        if (this.context === pending) this.context = null;
        if (attempt > 0) throw error;
      }
    }
  }

  private async pageJson<T>(expression: string, schema: v.GenericSchema<unknown, T>) {
    const result = await this.inWorld(expression, true);
    return v.parse(schema, JSON.parse(String(result.value)));
  }

  private async call(objectId: string, declaration: string, args: unknown[] = []) {
    const reply = v.parse(
      remoteSchema,
      await this.channel.command(
        "Runtime.callFunctionOn",
        {
          objectId,
          functionDeclaration: declaration,
          arguments: args.map((value) => ({ value })),
          returnByValue: true,
        },
        this.target.session,
      ),
    );
    if (reply.exceptionDetails) throw Error("Preview element call failed");
    return reply.result.value;
  }

  read(input: Parameters<PreviewOperatingHost["read"]>[0]) {
    // One sample at a time, so the page's snapshot is the one the gate issued last.
    const next = this.reading.catch(() => {}).then(() => this.sample(input));
    this.reading = next;
    return next;
  }

  private async sample({
    navigationId,
    controlEpoch,
    parts,
  }: Parameters<PreviewOperatingHost["read"]>[0]): ReturnType<PreviewOperatingHost["read"]> {
    const changed = { kind: "refused" as const, reason: "navigationChanged" as const };
    if (navigationId !== this.gate.navigationId) return changed;
    const sample: PreviewHostSample = {
      kind: "sampled",
      sampledAt: Date.now(),
      dialog: this.dialog,
      unavailable: [],
    };
    for (const part of parts) {
      if (part === "diagnostics") {
        sample.diagnostics = [...this.diagnostics];
        continue;
      }
      // An open dialog blocks its document, so nothing in it can be sampled until it is answered.
      if (this.dialog) {
        sample.unavailable.push(part);
        continue;
      }
      try {
        if (part === "text")
          sample.text = {
            ...(await this.pageJson(textExpression, textSchema)),
            sampledAt: Date.now(),
          };
        else if (part === "controls") {
          const snapshotId = this.gate.takeSnapshot(navigationId, controlEpoch);
          if (!snapshotId) return changed;
          const listed = await this.pageJson(
            `(${snapshotFunction})(${JSON.stringify(snapshotId)}, ${PREVIEW_LIMITS.maxSampledElements})`,
            v.object({ truncated: v.boolean(), elements: v.array(elementSchema) }),
          );
          sample.controls = { snapshotId, ...listed, sampledAt: Date.now() };
        } else {
          const image = await this.capture();
          sample.screenshot = {
            bytes: image.bytes,
            ...pngSize(image.bytes),
            capturedAt: image.sampledAt,
          };
        }
      } catch {
        sample.unavailable.push(part);
      }
    }
    return navigationId === this.gate.navigationId ? sample : changed;
  }

  private async element(reference: {
    snapshotId: string;
    elementId: string;
  }): Promise<Step<string>> {
    const index = /^e([1-9][0-9]*)$/.exec(reference.elementId)?.[1];
    if (!index) return refused("elementUnavailable");
    const result = await this.inWorld(
      `(() => { const s = globalThis.__krakaSnapshot; return s && s.id === ${JSON.stringify(reference.snapshotId)} ? (s.elements[${Number(index) - 1}] ?? null) : null; })()`,
      false,
    );
    return result.objectId ? ready(result.objectId) : refused("elementUnavailable");
  }

  private async point(objectId: string): Promise<Step<{ x: number; y: number }>> {
    const value = v.safeParse(pointSchema, await this.call(objectId, pointFunction));
    return value.success ? ready(value.output) : refused("elementUnavailable");
  }

  private mouse(
    type: "mouseMoved" | "mousePressed" | "mouseReleased",
    at: { x: number; y: number },
    held: boolean,
  ) {
    return this.channel.post(
      "Input.dispatchMouseEvent",
      {
        type,
        x: at.x,
        y: at.y,
        button: type === "mouseMoved" && !held ? "none" : "left",
        buttons: held ? 1 : 0,
        clickCount: type === "mouseMoved" ? 0 : 1,
      },
      this.target.session,
      dispatchTimeoutMs,
    );
  }

  async operate(operation: PreviewOperation): Promise<PreviewHostEffect> {
    const effect = await this.run(operation);
    previewHostObserver.report?.({
      kind: "disposition",
      commandId: operation.commandId,
      outcome:
        effect.kind === "dispatched"
          ? effect.result.effect
          : effect.kind === "refused"
            ? effect.reason
            : effect.kind,
      dispatches: this.gate.dispatchCount(operation.commandId),
    });
    return effect;
  }

  private run(operation: PreviewOperation): Promise<PreviewHostEffect> {
    const { action } = operation;
    const session = this.target.session;
    const done = (value?: string): PreviewActionResult => ({
      effect: "completed",
      action: action.kind,
      sampledAt: Date.now(),
      ...(value === undefined ? {} : { value }),
    });
    switch (action.kind) {
      case "click":
        return this.gate.run(operation, {
          lookup: () => this.element(action.element),
          prepare: (objectId) => this.point(objectId),
          dispatch: async (at) => {
            await Promise.all([
              this.mouse("mouseMoved", at, false),
              this.mouse("mousePressed", at, true),
              this.mouse("mouseReleased", at, false),
            ]);
            return done();
          },
        });
      case "type":
        return this.gate.run(operation, {
          lookup: () => this.element(action.element),
          prepare: async (objectId) =>
            (await this.call(objectId, "function () { return this.isConnected; }")) === true
              ? ready(objectId)
              : refused("elementUnavailable"),
          dispatch: async (objectId) => {
            // The page runs the focus and the browser routes the text on separate channels, so
            // the text is sent only after the page confirmed that this element holds the focus.
            const focused = v.parse(
              remoteSchema,
              await this.channel.post(
                "Runtime.callFunctionOn",
                { objectId, functionDeclaration: focusFunction, returnByValue: true },
                session,
                dispatchTimeoutMs,
              ),
            );
            if (focused.exceptionDetails || focused.result.value !== true)
              throw new PreviewDispatchRefused("elementUnavailable");
            await this.channel.post(
              "Input.insertText",
              { text: action.text },
              session,
              dispatchTimeoutMs,
            );
            return done();
          },
        });
      case "select":
        return this.gate.run(operation, {
          lookup: () => this.element(action.element),
          prepare: async (objectId) =>
            (await this.call(objectId, selectableFunction, [action.values])) === true
              ? ready(objectId)
              : refused("elementUnavailable"),
          dispatch: async (objectId) => {
            await this.channel.post(
              "Runtime.callFunctionOn",
              {
                objectId,
                functionDeclaration: selectFunction,
                arguments: [{ value: action.values }],
                returnByValue: true,
              },
              session,
              dispatchTimeoutMs,
            );
            return done();
          },
        });
      case "drag":
        return this.gate.run(operation, {
          lookup: async (): Promise<Step<{ from: string; to: string }>> => {
            const from = await this.element(action.from);
            if (from.kind !== "ready") return from;
            const to = await this.element(action.to);
            return to.kind === "ready" ? ready({ from: from.value, to: to.value }) : to;
          },
          prepare: async (objects) => {
            // The target is measured last, so its point is the one on screen at dispatch.
            const from = await this.point(objects.from);
            if (from.kind !== "ready") return from;
            const to = await this.point(objects.to);
            if (to.kind !== "ready") return to;
            const source = await this.point(objects.from);
            return source.kind === "ready" ? ready({ from: source.value, to: to.value }) : source;
          },
          dispatch: async ({ from, to }) => {
            await this.drag(from, to);
            return done();
          },
        });
      case "dialog":
        return this.gate.run(operation, {
          unqueued: true,
          lookup: async () =>
            this.dialog?.dialogId === action.dialogId ? ready(null) : refused("dialogUnavailable"),
          prepare: async () =>
            this.dialog?.dialogId === action.dialogId ? ready(null) : refused("dialogUnavailable"),
          dispatch: async () => {
            await this.channel.post(
              "Page.handleJavaScriptDialog",
              {
                accept: action.response === "accept",
                ...(action.promptText === undefined ? {} : { promptText: action.promptText }),
              },
              session,
              dispatchTimeoutMs,
            );
            return done();
          },
        });
      case "evaluate":
        return this.gate.run(operation, {
          lookup: async () => ready(null),
          dispatch: async (): Promise<PreviewActionResult> => {
            const failed = (name: string, message: string): PreviewActionResult => ({
              effect: "evaluationFailed",
              action: "evaluate",
              sampledAt: Date.now(),
              error: { name, message },
            });
            let raw: unknown;
            try {
              raw = await this.channel.post(
                "Runtime.evaluate",
                {
                  expression: action.expression,
                  returnByValue: true,
                  awaitPromise: true,
                  userGesture: true,
                },
                session,
                dispatchTimeoutMs,
              );
            } catch (error) {
              const message = error instanceof Error ? error.message : "";
              // The browser answered that it cannot return this value. The page did run the code.
              if (message.startsWith("Browser ")) throw error;
              return failed("NotSerializable", message);
            }
            const reply = v.parse(remoteSchema, raw);
            if (reply.exceptionDetails)
              return failed(
                reply.exceptionDetails.exception?.className ?? "Error",
                reply.exceptionDetails.exception?.description ??
                  reply.exceptionDetails.text ??
                  "Evaluation failed",
              );
            const text =
              reply.result.type === "undefined" ? undefined : JSON.stringify(reply.result.value);
            return text === undefined && reply.result.type !== "undefined"
              ? failed("NotSerializable", "The value has no JSON form")
              : done(text);
          },
        });
    }
  }

  /** The browser hands over the drag it would have started, and the drop is dispatched at the target. */
  private async drag(from: { x: number; y: number }, to: { x: number; y: number }) {
    const session = this.target.session;
    const intercepted = Promise.withResolvers<unknown>();
    const stop = this.channel.subscribe((message) => {
      if (message.sessionId !== session || message.method !== "Input.dragIntercepted") return;
      const params = message.params;
      intercepted.resolve(
        params && typeof params === "object" && "data" in params ? params.data : null,
      );
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.all([
        this.channel.post("Input.setInterceptDrags", { enabled: true }, session, dispatchTimeoutMs),
        this.mouse("mouseMoved", from, false),
        this.mouse("mousePressed", from, true),
        this.mouse("mouseMoved", { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, true),
        this.mouse("mouseMoved", to, true),
      ]);
      // An element that is not draggable starts no drag. The pointer then just moved while pressed.
      const data = await Promise.race([
        intercepted.promise,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), 2_000);
        }),
      ]);
      await this.channel.command("Input.setInterceptDrags", { enabled: false }, session);
      if (!data) {
        await this.mouse("mouseReleased", to, false);
        return;
      }
      for (const type of ["dragEnter", "dragOver", "drop"])
        await this.channel.command(
          "Input.dispatchDragEvent",
          { type, x: to.x, y: to.y, data },
          session,
        );
    } finally {
      clearTimeout(timer);
      stop();
    }
  }

  wait({ wait, timeoutMs }: { wait: PreviewWait; timeoutMs: number }) {
    if (wait.navigationId !== this.gate.navigationId)
      return Promise.resolve(
        v.parse(PreviewWaitResultSchema, {
          commandId: wait.commandId,
          address: wait.address,
          navigationId: wait.navigationId,
          sampledAt: Date.now(),
          outcome: "navigationChanged",
        }),
      );
    return this.waits.register({
      wait,
      timeoutMs,
      install: async (sample) => {
        // The page listener has its own ID, so two callers who picked one command ID stay apart.
        const id = crypto.randomUUID();
        this.samplers.set(id, sample);
        try {
          await this.inWorld(
            `(${waitFunction})(${JSON.stringify(id)}, ${JSON.stringify(wait.conditions)}, ${JSON.stringify(binding)})`,
            true,
          );
        } catch (error) {
          this.samplers.delete(id);
          throw error;
        }
        const installedIn = this.context;
        return () => {
          this.samplers.delete(id);
          // A document that is gone took its listener along. Only a live one needs the removal.
          if (installedIn && this.context === installedIn)
            void installedIn
              .then((contextId) =>
                this.channel.command(
                  "Runtime.evaluate",
                  {
                    expression: `globalThis.__krakaWaits?.get(${JSON.stringify(id)})?.()`,
                    contextId,
                  },
                  this.target.session,
                ),
              )
              .catch(() => {});
        };
      },
    });
  }
}
