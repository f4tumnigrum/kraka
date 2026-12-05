import { test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, Page } from "playwright";
import { repositoryRoot } from "./repository";

export const socketWatch = `(() => {
  const closes = [];
  Object.defineProperty(window, "__socketCloses", { value: closes });
  const Native = window.WebSocket;
  window.WebSocket = new Proxy(Native, {
    construct(target, args, newTarget) {
      const socket = Reflect.construct(target, args, newTarget);
      socket.addEventListener("close", (event) => {
        closes.push({ at: new Date().toISOString(), url: String(args[0]), code: event.code, reason: event.reason });
      });
      return socket;
    },
  });
})()`;

export async function watchSockets(context: BrowserContext) {
  await context.addInitScript(socketWatch);
}

export type Watched = { readonly label: string; readonly page: Page };

async function closesOf(page: Page) {
  if (page.isClosed()) return "page closed";
  try {
    const seen = (await page.evaluate("window.__socketCloses ?? null")) as
      | { at: string; url: string; code: number; reason: string }[]
      | null;
    if (seen === null) return "not watched";
    if (!seen.length) return "none";
    return seen.map((close) => `${close.at} ${close.code} ${close.reason || "-"}`).join(", ");
  } catch (error) {
    return `unreadable (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`;
  }
}

export function liveCase(
  suite: string,
  explain: () => {
    readonly pages: readonly Watched[];
    readonly daemon: string;
    readonly trail: readonly string[];
    readonly thread?: (id: string) => Promise<unknown>;
  },
) {
  return (title: string, body: () => Promise<void>, timeout: number) =>
    test(
      title,
      async () => {
        const number = /^(\d+)\./.exec(title)?.[1] ?? "x";
        try {
          await body();
        } catch (error) {
          const directory = join(repositoryRoot, ".build", "live", "failures", suite);
          mkdirSync(directory, { recursive: true });
          const facts = explain();
          const lines = [
            `---- ${suite}: ${title.slice(0, 120)} failed`,
            `step: ${error instanceof Error ? (error.message.split("\n").find((line) => line.includes("waiting for")) ?? error.message.split("\n")[0]) : String(error)}`,
            ...(facts.trail.length ? [`trail: ${facts.trail.slice(-8).join(" > ")}`] : []),
          ];
          for (const { label, page } of facts.pages) {
            const path = join(directory, `${number.padStart(2, "0")}-${label}.png`);
            const saved = page.isClosed()
              ? "page closed"
              : await page.screenshot({ path, timeout: 5_000 }).then(
                  () => path,
                  (failure: unknown) => `no screenshot (${String(failure).split("\n")[0]})`,
                );
            const url = page.isClosed() ? "-" : page.url();
            lines.push(`${label}: url ${url}`);
            const open = /\/c\/([0-9a-f-]{36})$/.exec(url)?.[1];
            if (open !== undefined && facts.thread)
              lines.push(
                `${label}: thread rounds ${await facts.thread(open).then(
                  (rounds) => JSON.stringify(rounds).slice(0, 1500),
                  (failure: unknown) => `unreadable (${String(failure).split("\n")[0]})`,
                )}`,
              );
            lines.push(`${label}: socket closes ${await closesOf(page)}`);
            lines.push(`${label}: screenshot ${saved}`);
          }
          lines.push("fixture daemon stderr, last 40 lines:", facts.daemon || "(empty)", "----");
          process.stderr.write(`${lines.join("\n")}\n`);
          throw error;
        }
      },
      timeout,
    );
}
