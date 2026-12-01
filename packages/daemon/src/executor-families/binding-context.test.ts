import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import type { ExecutorRegistration } from "@kraka/environment";
import { StoredRegistrationSchema } from "@kraka/protocol";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";
import * as families from "./registry";

let dir: string;
beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "kraka-binding-context-")));
}, 30000);
afterAll(async () => {
  if (dir) await removeFixtureState(dir);
}, 60000);

// No executor is installed at this path, so every family reports what it can without one.
const registration = (family: string, patch: object = {}): ExecutorRegistration =>
  v.parse(StoredRegistrationSchema, {
    family,
    instanceId: "fixture-instance",
    version: "1",
    displayName: "Fixture",
    enabled: true,
    credential: null,
    model: null,
    permission: { ceiling: "ask", selected: "ask" },
    driver: {
      executable: join(dir, "absent-executor"),
      endpoint: null,
      configurationRoot: join(dir, "configuration"),
      historyRoot: join(dir, "history"),
      variables: {},
    },
    ...patch,
  });

for (const family of Object.values(families))
  test(`${family.family}: saving the instance again keeps the identity its threads resume under`, async () => {
    const context = async (reg: ExecutorRegistration, cwd = dir) =>
      (await family.probe(reg, cwd, {})).bindingContext;
    const first = await context(registration(family.family));
    // A later configuration version with a new name and permission ceiling.
    expect(
      await context(
        registration(family.family, {
          version: "2",
          displayName: "Renamed",
          permission: { ceiling: "edits", selected: "ask" },
        }),
      ),
    ).toBe(first);
    // Another instance, another credential binding or another directory is another identity.
    expect(await context(registration(family.family, { instanceId: "other-instance" }))).not.toBe(
      first,
    );
    expect(
      await context(
        registration(family.family, {
          credential: { ownerId: "owner", namespace: "fixture", key: "token", version: "1" },
        }),
      ),
    ).not.toBe(first);
    expect(await context(registration(family.family), join(dir, "elsewhere"))).not.toBe(first);
  }, 60000);
