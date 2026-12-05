import { expect, test } from "bun:test";
import { loopbackEndpoint } from "./browser-daemon";

test("only a plain loopback listener replaces the writer's own published endpoint", () => {
  expect(loopbackEndpoint("http://127.0.0.1:4310")).toBe("ws://127.0.0.1:4310/ws");
  expect(loopbackEndpoint("https://127.0.0.1:4310")).toBeNull();
  expect(loopbackEndpoint("https://studio.example-tail.ts.net:4310")).toBeNull();
  expect(loopbackEndpoint("http://192.168.1.20:4310")).toBeNull();
}, 5_000);
