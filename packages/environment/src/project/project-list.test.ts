import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  EnvironmentIdSchema,
  HostInstanceIdSchema,
  PrincipalIdSchema,
  type AuthorizationTarget,
  type PermissionItem,
  type ProjectId,
} from "@kraka/protocol";
import { removeFixtureState } from "../../../../tools/fixtures/replay-process";
import { registerProject } from "../thread/first-send";
import { openStore } from "../store/first-send-store";
import { openWriter } from "../store/writer";

const id = () => v.parse(CommandIdSchema, crypto.randomUUID());

test("the project list holds the projects its reader may view, and is empty rather than refused", async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-project-list-")));
  try {
    const state = join(dir, "state");
    mkdirSync(state, { mode: 0o700 });
    const locked = await openWriter(
      state,
      v.parse(HostInstanceIdSchema, crypto.randomUUID()),
      performance.now() + 5000,
    );
    if (locked.kind !== "writer") throw Error(locked.kind);
    const store = openStore(locked.lease);
    const service = store.services.projects;
    try {
      const environmentId = locked.lease.environmentId;
      const owner = {
        environmentId,
        id: v.parse(PrincipalIdSchema, "owner"),
        allows: () => true,
      };
      const register = (name: string) => {
        const realPath = join(dir, name);
        mkdirSync(realPath);
        const receipt = registerProject({
          actor: owner,
          commandId: id(),
          transaction: store,
          environmentId,
          realPath,
        });
        if (receipt.kind !== "accepted" || receipt.result.kind !== "projectRegistered")
          throw Error("Project registration failed");
        return receipt.result.project;
      };
      const A = register("A"),
        B = register("B");
      /** A device whose grants cover the listed projects and nothing at the environment. */
      const pairedOn = (...projects: ProjectId[]) => ({
        environmentId,
        id: v.parse(PrincipalIdSchema, "device"),
        allows: (permission: PermissionItem, target: AuthorizationTarget) =>
          permission === "thread.view" &&
          target.kind === "project" &&
          projects.includes(target.projectId),
      });
      const listed = (actor: Parameters<typeof service.list>[0]) => {
        const receipt = service.list(actor, id());
        if (receipt.kind !== "accepted" || receipt.result.kind !== "projectList")
          return receipt.kind === "rejected" ? receipt.failure.kind : receipt.kind;
        return receipt.result.projects.map((project) => project.id);
      };
      expect(listed(owner)).toEqual([A.id, B.id]);
      // Pairing on A grants nothing at the environment. The list is A alone, without a trace of B.
      expect(listed(pairedOn(A.id))).toEqual([A.id]);
      expect(listed(pairedOn(B.id))).toEqual([B.id]);
      expect(listed(pairedOn(A.id, B.id))).toEqual([A.id, B.id]);
      // No visible project is an empty list, the same answer as an environment without projects.
      expect(listed(pairedOn())).toEqual([]);
      // Another right on a project is not the right to see it listed.
      expect(
        listed({
          ...pairedOn(),
          allows: (permission) => permission === "workspace.change",
        }),
      ).toEqual([]);
      // A caller of another environment still learns nothing here.
      expect(
        listed({ ...owner, environmentId: v.parse(EnvironmentIdSchema, "another-environment") }),
      ).toBe("notFound");
    } finally {
      await service.close();
      store.db.close(true);
      locked.close();
    }
  } finally {
    await removeFixtureState(dir);
  }
}, 60000);
