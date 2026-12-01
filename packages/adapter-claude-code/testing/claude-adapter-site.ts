import { realpathSync } from "node:fs";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  NativeRootTurnIdSchema,
  ProjectIdSchema,
  ThreadIdSchema,
  type CapabilityId,
  type InstancePermission,
  type NativeSessionId,
} from "@kraka/protocol";
import type { AdapterAttachment, AdapterEventPayload } from "@kraka/environment";
import { createClaudeCodeAdapter } from "@kraka/adapter-claude-code";
import { claudePeerControl } from "../../../tools/fixtures/shared/claude-peer-control";
import { Journal } from "../../../tools/fixtures/shared/journal";

/** Compiles the CLI peer into a directory and returns its absolute path. */
export async function buildClaudeAdapterPeer(dir: string) {
  const executable = join(dir, process.platform === "win32" ? "peer.exe" : "peer");
  const child = Bun.spawn(
    [
      process.execPath,
      "build",
      "--compile",
      resolve(import.meta.dir, "claude-cli-peer.ts"),
      "--outfile",
      executable,
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  const [code, error] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (code !== 0) throw Error(error);
  return executable;
}
export const instance = {
  family: "claude-code",
  instanceId: v.parse(ExecutorInstanceIdSchema, "claude-workflow-test"),
} as const;
export const threadId = v.parse(ThreadIdSchema, "thread-one");
export const delivery = () => v.parse(DeliveryIdSchema, crypto.randomUUID());
export const task = (id: string) => v.parse(NativeRootTurnIdSchema, id);
export function permit<C extends CapabilityId>(capability: C) {
  return { ...instance, capabilityVersion: 1, capability, support: { kind: "native" as const } };
}
export type Children = Extract<AdapterEventPayload, { kind: "childChanged" }>;
export type Context = Extract<AdapterEventPayload, { kind: "contextOperation" }>;

/** One account, one project directory and one control channel. Every query of a case opens here. */
export async function claudeAdapterSite(
  executable: string,
  dir: string,
  scenario: "workflow" | "history",
) {
  const control = claudePeerControl();
  const cwd = await mkdtemp(join(dir, "project-")),
    config = join(cwd, "account");
  await mkdir(config);
  const adapter = (extra: Record<string, string> = {}, commands = ["compact", "clear"]) =>
    createClaudeCodeAdapter({
      executable,
      commands,
      workingDirectory: cwd,
      model: "claude-sonnet-4-6",
      environment: {
        CLAUDE_CONFIG_DIR: config,
        KRAKA_CLAUDE_PEER: control.url,
        KRAKA_CLAUDE_CASE: scenario,
        ...extra,
      },
    });
  const live = new Set<() => Promise<void>>();
  async function open(
    resume: NativeSessionId | null = null,
    using = adapter(),
    permission: InstancePermission = { selected: "ask", ceiling: "ask" },
  ) {
    const attemptId = v.parse(AttemptIdSchema, crypto.randomUUID());
    const opened = await using.open({
      instance,
      resume,
      attemptId,
      setup: {
        workingDirectory: cwd,
        additionalDirectories: [],
        model: { id: "claude-sonnet-4-6", options: {} },
        permission,
        environment: {},
      },
    });
    if (opened.kind !== "ok") throw Error(JSON.stringify(opened));
    const session = opened.value,
      native = session.handle.binding.nativeSessionId;
    const events = new Journal<AdapterEventPayload>();
    const reader = (async () => {
      for await (const event of using.events(session, null)) events.push(event.payload);
    })();
    const close = async () => {
      if (!live.delete(close)) return;
      await using.close(session, "shutdown");
      await reader;
    };
    live.add(close);
    const wait = async <K extends AdapterEventPayload["kind"]>(
      kind: K,
      match: (event: Extract<AdapterEventPayload, { kind: K }>) => boolean = () => true,
    ) => {
      const narrowed = (p: AdapterEventPayload): p is Extract<AdapterEventPayload, { kind: K }> =>
        p.kind === kind;
      const event = await events.until(
        (p) => p.kind === "sessionLost" || (narrowed(p) && match(p)),
      );
      if (!narrowed(event)) throw Error(JSON.stringify(event));
      return event;
    };
    async function send(text: string, carriers: readonly AdapterAttachment[] = []) {
      const id = v.parse(MessageIdSchema, crypto.randomUUID()),
        deliveryId = delivery();
      const images = carriers.some((c) => c.reference.kind === "image");
      const capability = images
        ? "submitImageInput"
        : carriers.length
          ? "submitFileInput"
          : "submitTextInput";
      const sent = await using.invoke(session, permit(capability), {
        kind: "deliverInput",
        capability,
        attemptId,
        deliveryId,
        input: { id, text, references: [], attachments: carriers.map((c) => c.reference) },
        ...(carriers.length && { carriers }),
      });
      if (
        sent.kind !== "ok" ||
        sent.value.kind !== "written" ||
        sent.value.deliveryId !== deliveryId
      )
        throw Error("Input was not written: " + JSON.stringify(sent));
      return task(id);
    }
    const children = () => events.items.filter((p): p is Children => p.kind === "childChanged");
    return {
      adapter: using,
      session,
      handle: session.handle,
      native,
      events,
      wait,
      send,
      close,
      children,
      attemptId,
    };
  }
  return {
    control,
    cwd,
    config,
    adapter,
    open,
    /** One completed round in a query of its own, as a later resume finds it saved. */
    async round(text: string, resume: NativeSessionId | null = null) {
      const query = await open(resume);
      try {
        const root = await query.send(text);
        await query.wait("roundEnded");
        return { root, native: query.native };
      } finally {
        await query.close();
      }
    },
    async close() {
      try {
        for (const close of [...live]) await close();
      } finally {
        await control.close();
      }
    },
  };
}
/** The saved conversation of one session, as the SDK history readers return its visible text. */
export async function savedClaudeText(
  s: Awaited<ReturnType<typeof claudeAdapterSite>>,
  session: NativeSessionId,
) {
  const page = await s.adapter().invoke(instance, permit("readHistory"), {
    kind: "service",
    capability: "readHistory",
    deliveryId: delivery(),
    request: {
      kind: "discover",
      instance,
      credentialVersion: null,
      projectId: v.parse(ProjectIdSchema, "project"),
      canonicalDirectory: realpathSync.native(s.cwd),
      cursor: null,
      session,
    },
  });
  if (page.kind !== "ok" || page.value.result.kind !== "messages")
    throw Error(JSON.stringify(page));
  return page.value.result.messages.map((m) => m.text);
}
export type { AdapterAttachment };
