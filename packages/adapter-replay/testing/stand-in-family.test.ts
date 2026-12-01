import { expect, test } from "bun:test";
import { eventQueue } from "./stand-in-family";

type Payload = { kind: "roundStarted" | "contentDelta" | "roundEnded"; n: number };
async function all(reader: AsyncGenerator<{ position: number; payload: Payload }>) {
  const read: string[] = [];
  for await (const { position, payload } of reader) read.push(`${position}:${payload.kind}`);
  return read;
}

test("a reader gets every pushed payload in order, numbered from 1", async () => {
  const queue = eventQueue<Payload>();
  queue.push({ kind: "roundStarted", n: 1 });
  queue.push({ kind: "contentDelta", n: 2 });
  queue.close();
  expect(await all(queue.read())).toEqual(["1:roundStarted", "2:contentDelta"]);
}, 30000);
test("a reader is done after the payload that ends the round", async () => {
  const queue = eventQueue<Payload>();
  queue.push({ kind: "roundStarted", n: 1 });
  queue.push({ kind: "roundEnded", n: 2 });
  queue.push({ kind: "contentDelta", n: 3 });
  expect(await all(queue.read())).toEqual(["1:roundStarted", "2:roundEnded"]);
}, 30000);
test("a waiting reader is woken by a push and ended by a close", async () => {
  const queue = eventQueue<Payload>();
  const reader = queue.read();
  const first = reader.next();
  queue.push({ kind: "roundStarted", n: 1 });
  expect((await first).value).toEqual({ position: 1, payload: { kind: "roundStarted", n: 1 } });
  const second = reader.next();
  expect(queue.closed).toBe(false);
  queue.close();
  expect((await second).done).toBe(true);
  expect(queue.closed).toBe(true);
}, 30000);
test("each reader starts at the first payload", async () => {
  const queue = eventQueue<Payload>();
  queue.push({ kind: "roundStarted", n: 1 });
  queue.push({ kind: "roundEnded", n: 2 });
  expect(await all(queue.read())).toEqual(["1:roundStarted", "2:roundEnded"]);
  expect(await all(queue.read())).toEqual(["1:roundStarted", "2:roundEnded"]);
}, 30000);
