import { expect, test } from "bun:test";
import * as v from "valibot";
import { EnvironmentIdSchema, ThreadIdSchema } from "@kraka/protocol";
import { linkRoute, threadRoute } from "./thread-links";

const target = (environmentId: string, threadId: string) => ({
  environmentId: v.parse(EnvironmentIdSchema, environmentId),
  threadId: v.parse(ThreadIdSchema, threadId),
});

const machineOf = (environmentId: string) =>
  environmentId === "env-local" ? "local" : environmentId === "env-studio" ? "env-studio" : null;

test("a thread link opens the short route for this computer and the machine route for an added one", () => {
  expect(linkRoute(target("env-local", "thread-1"), machineOf)).toBe("/c/thread-1");
  expect(linkRoute(target("env-studio", "thread 2"), machineOf)).toBe("/c/env-studio/thread%202");
});

test("a link to a machine that is not added opens its page so the person can add it", () => {
  expect(linkRoute(target("env-elsewhere", "thread-3"), machineOf)).toBe(
    "/c/env-elsewhere/thread-3",
  );
  expect(linkRoute(target("settings", "thread-3"), machineOf)).toBeNull();
  expect(linkRoute(target("env/../x", "thread-3"), machineOf)).toBeNull();
});

test("background notifications open the route of the machine they came from", () => {
  expect(threadRoute("thread-1")).toBe("/c/thread-1");
  expect(threadRoute("thread-1", "env-studio")).toBe("/c/env-studio/thread-1");
});
