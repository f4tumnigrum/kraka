import { expect, test } from "bun:test";
import { join } from "node:path";
import * as v from "valibot";
import { openStore, openWriter, type LocalActor } from "@kraka/environment";
import {
  CommandIdSchema,
  EnvironmentSessionIdSchema,
  HostInstanceIdSchema,
  PrincipalIdSchema,
  type CommandReceipt,
} from "@kraka/protocol";
import { withState } from "../../../../tools/fixtures/shared/replay-process";
import { loginPeer } from "../../../../tools/fixtures/shared/login-control";
import * as registered from "../executor-families/registry";
import { ExecutorInstances } from "./executor-instances";
import type { LoginRequest, LoginSession } from "./instance-login";

const owner = v.parse(PrincipalIdSchema, "fixture-owner-A");

test(
  "a first sign-in without an expected account shows the browser page, accepts the account signed in to and refreshes readiness",
  () =>
    withState(async (dir) => {
      const peer = await loginPeer(dir);
      const lock = await openWriter(
        join(dir, "state"),
        v.parse(HostInstanceIdSchema, crypto.randomUUID()),
        performance.now() + 3000,
      );
      if (lock.kind !== "writer") throw Error("Writer required");
      const store = openStore(lock.lease);
      const instances = new ExecutorInstances(store, [registered.codex], {
        now: peer.now,
        at: () => () => {},
      });
      try {
        const { reg } = await peer.profile("A", owner);
        if (!reg.credential) throw Error("Missing fixture credential");
        instances.registry.storeSecret(reg.instanceId, reg.credential, "fixture-secret-A");
        expect(await instances.registry.save(reg, null)).toBe(true);
        const session: LoginSession = {
          id: v.parse(EnvironmentSessionIdSchema, "owner-session"),
          owner,
          active: () => true,
          signal: new AbortController().signal,
        };
        const ctx = (allows: LocalActor["allows"] = () => true) => ({
          actor: { id: owner, environmentId: lock.lease.environmentId, allows },
          commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
          transaction: store,
        });
        const ask = (
          context: ReturnType<typeof ctx>,
          method: LoginRequest["method"],
          payload: object,
          minor = 15,
        ): Promise<CommandReceipt> =>
          instances.login.command(context, session, {
            method,
            commandId: context.commandId,
            payload,
            protocolVersion: { major: 1, minor },
          } as never);
        const start = { instanceId: reg.instanceId, interaction: "browser" };
        expect(await ask(ctx(), "executor.startLogin", start, 14)).toMatchObject({
          kind: "rejected",
          failure: { kind: "unsupported" },
        });
        const paired: LocalActor["allows"] = (permission) => permission !== "settings.change";
        expect(await ask(ctx(paired), "executor.startLogin", start)).toMatchObject({
          kind: "rejected",
          failure: { kind: "missingPermission", permission: "settings.change" },
        });
        const started = await ask(ctx(), "executor.startLogin", start);
        if (started.kind !== "accepted" || started.result.kind !== "instanceLogin")
          throw Error(JSON.stringify(started));
        expect(started.result.phase).toBe("browser");
        expect(started.result.interaction?.kind).toBe("browser");
        expect(instances.list(owner, owner)[0]?.setup?.nextStep).toEqual({
          kind: "signInHere",
          interactions: ["browser", "deviceCode"],
          command: "codex login",
          inProgram: null,
        });
        const target = { instanceId: reg.instanceId, flowId: started.result.flowId };
        expect(await ask(ctx(paired), "executor.cancelLogin", target)).toMatchObject({
          kind: "rejected",
          failure: { kind: "missingPermission" },
        });
        peer.profiles.A.account = "first@example.invalid";
        peer.profiles.A.callback.resolve(true);
        let phase: string | undefined;
        for (let n = 0; n < 200 && phase !== "authenticated" && phase !== "failed"; n++) {
          await Bun.sleep(25);
          const read = await ask(ctx(), "executor.readLogin", target);
          phase =
            read.kind === "accepted" && read.result.kind === "instanceLogin"
              ? read.result.phase
              : undefined;
        }
        expect(phase).toBe("authenticated");
        const [listed] = instances.list(owner, owner);
        expect(listed?.readiness?.authenticated.state).toBe("yes");
        expect(listed?.setup?.status.authenticated).toEqual({ state: "yes", reason: null });
      } finally {
        await instances.close();
        await peer.close();
        store.db.close(true);
        lock.close();
      }
    }),
  60_000,
);
