import { expect, test } from "bun:test";
import { writerStart } from "@kraka/environment";
import { isProcessInTree, sampleOperatingSystem } from "./port-discovery";

test("executor listener ownership follows only current verified descendants", () => {
  const parents = new Map([
    [20, 10],
    [21, 20],
    [30, 1],
  ]);
  expect(isProcessInTree(10, 10, parents)).toBe(true);
  expect(isProcessInTree(20, 10, parents)).toBe(true);
  expect(isProcessInTree(21, 10, parents)).toBe(true);
  expect(isProcessInTree(30, 10, parents)).toBe(false);
  expect(isProcessInTree(99, 10, parents)).toBe(false);
}, 30000);

test("the operating system sample names this process as the owner of its own listener", async () => {
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  });
  try {
    const sample = await sampleOperatingSystem();
    const own = sample.listeners.filter((listener) => listener.port === server.port);
    expect(own).toEqual([
      {
        port: server.port,
        address: { kind: "ipv4", address: "127.0.0.1" },
        pid: process.pid,
        process: { pid: process.pid, startedAt: await writerStart(process.pid) },
      },
    ]);
    expect(isProcessInTree(process.pid, process.ppid, sample.parents)).toBe(true);
  } finally {
    server.stop(true);
  }
}, 60_000);
