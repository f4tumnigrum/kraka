import { afterEach, expect, test } from "bun:test";
import * as v from "valibot";
import { projectDirectory, type SessionSetup } from "@kraka/environment";
import {
  CommandIdSchema,
  ExecutorInstanceIdSchema,
  type InstancePermission,
  type PermissionMode,
  type ProtocolVersion,
} from "@kraka/protocol";
import * as registered from "../executor-families/registry";
import { dispatchSite, type DispatchSite } from "../../testing/dispatch-script";
import { executorWarm } from "../signed-requests/warm-request";
import { warmExecutor } from "./warm-spares";

const TIMEOUT = 15000;
const command = () => v.parse(CommandIdSchema, crypto.randomUUID());

let site: DispatchSite | undefined;
afterEach(async () => {
  await site?.close();
  site = undefined;
}, TIMEOUT);

async function warmSite(permission: InstancePermission = { ceiling: "edits", selected: "ask" }) {
  const warmed: SessionSetup[] = [];
  const made = await dispatchSite(
    {
      base: registered.codex,
      declare: (d) => ({ ...d, permission: { ...d.permission, modes: ["ask", "edits", "open"] } }),
      probe: (probe) => ({
        ...probe,
        async warm(setup) {
          warmed.push(setup);
        },
      }),
    },
    permission,
  );
  site = made;
  const warm = async (
    options: {
      mode?: PermissionMode;
      grant?: PermissionMode | null;
      allowed?: boolean;
      instanceId?: string;
    } = {},
  ) => {
    const { receipt, warming } = warmExecutor({
      store: made.store,
      executors: made.instances,
      actor: { ...made.actor, allows: () => options.allowed ?? true },
      commandId: command(),
      payload: {
        projectId: made.projectId,
        instanceId: v.parse(ExecutorInstanceIdSchema, options.instanceId ?? made.instance),
        model: null,
        mode: options.mode ?? "ask",
      },
      grant: () => (options.grant === undefined ? "open" : options.grant),
    });
    await warming;
    return receipt;
  };
  return { made, warmed, warm };
}

test(
  "a warm hint prepares the setup a new thread would get and answers at once",
  async () => {
    const { made, warmed, warm } = await warmSite();
    expect(await warm({ mode: "edits" })).toMatchObject({
      kind: "accepted",
      result: { kind: "executorWarmed" },
    });
    const cwd = projectDirectory(made.store, made.projectId);
    expect(warmed).toEqual([
      {
        workingDirectory: cwd ?? "",
        additionalDirectories: [],
        environment: {},
        model: { id: "test", options: {} },
        permission: { ceiling: "edits", selected: "edits" },
      },
    ]);
    const entry = await made.instances.lookup(made.instance, made.actor.id, made.projectId);
    const chosen = made.instances.select(entry, undefined, "ask");
    expect(await warm()).toMatchObject({ kind: "accepted" });
    expect(warmed.at(-1)).toEqual({
      workingDirectory: chosen?.cwd ?? "",
      additionalDirectories: [],
      environment: {},
      model: chosen?.model ?? { id: "", options: {} },
      permission: chosen?.sessionPermission ?? { ceiling: "ask", selected: "ask" },
    });
    expect(await warm()).toMatchObject({ kind: "accepted" });
    expect(warmed).toHaveLength(3);
  },
  TIMEOUT,
);

test(
  "a warm hint is refused without send rights, for an unknown or disabled instance, and above a ceiling",
  async () => {
    const { made, warmed, warm } = await warmSite();
    const failure = async (options: Parameters<typeof warm>[0]) => {
      const receipt = await warm(options);
      return receipt.kind === "rejected" ? receipt.failure : null;
    };
    expect(await failure({ allowed: false })).toEqual({ kind: "notFound" });
    expect(await failure({ instanceId: "missing" })).toEqual({ kind: "notFound" });
    expect(await failure({ grant: null })).toEqual({ kind: "unsupported" });
    expect(await failure({ mode: "edits", grant: "ask" })).toEqual({ kind: "unsupported" });
    expect(warmed).toEqual([]);
    expect(await warm()).toMatchObject({ kind: "accepted" });
    expect(await failure({ mode: "open" })).toEqual({ kind: "unsupported" });
    expect(warmed).toHaveLength(1);
    const reg = made.instances.registry.current(made.instance);
    if (!reg) throw Error("Missing instance");
    made.instances.setEnabled(
      { actor: made.actor, commandId: command(), transaction: made.store },
      { instanceId: made.instance, enabled: false, expectedVersion: reg.version },
    );
    expect(await failure({})).toEqual({ kind: "executorDisabled", instanceId: made.instance });
    expect(warmed).toHaveLength(1);
  },
  TIMEOUT,
);

test("the request below minor 21 is unsupported and touches nothing", () => {
  const protocolVersion: ProtocolVersion = { major: 1, minor: 20 };
  const request = {
    method: "executor.warm",
    commandId: command(),
    protocolVersion,
    payload: {},
  } as unknown as Parameters<typeof executorWarm>[0];
  const context = new Proxy(
    {},
    {
      get() {
        throw Error("The handler read its context");
      },
    },
  ) as Parameters<typeof executorWarm>[1];
  expect(executorWarm(request, context)).toEqual({
    kind: "rejected",
    commandId: request.commandId,
    failure: { kind: "unsupported" },
  });
});
