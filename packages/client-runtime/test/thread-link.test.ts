import { expect, test } from "bun:test";
import { EnvironmentIdSchema, ThreadIdSchema } from "@kraka/protocol";
import * as v from "valibot";
import { formatThreadLink, parseThreadLink } from "../src/thread-link";

test("thread links encode each identifier as one UTF-8 path segment", () => {
  const environmentId = v.parse(EnvironmentIdSchema, "環境/a"),
    threadId = v.parse(ThreadIdSchema, "thread b");
  const link = formatThreadLink({ environmentId, threadId });
  expect(link).toBe("kraka://thread/%E7%92%B0%E5%A2%83%2Fa/thread%20b");
  expect(parseThreadLink(link)).toEqual({ environmentId, threadId });
});

test("thread links reject malformed or decorated URLs", () => {
  for (const link of [
    "kraka://thread/env/%ZZ",
    "kraka://thread/env/thread/extra",
    "kraka://user@thread/env/thread",
    "kraka://thread:8080/env/thread",
    "kraka://thread/env/thread?query=1",
    "kraka://thread/env/thread#fragment",
  ])
    expect(() => parseThreadLink(link)).toThrow("Invalid thread link");
});
