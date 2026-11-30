import {
  bindExecutorAdapter,
  type ExecutorFamily,
  type FamilyProbe,
  type ProbeScope,
} from "@kraka/environment";
import { canonicalJson } from "@kraka/protocol";
import { ServiceOwner } from "./service";
import { createOpenCodeAdapter } from "./adapter";
import { declaration } from "./capabilities";
const owners = new WeakMap<NonNullable<ProbeScope["onClose"]>, Map<string, ServiceOwner>>();
export const opencodeFamily: ExecutorFamily = {
  family: "opencode",
  supports: (r) =>
    !!(r.driver.endpoint || r.driver.executable) &&
    !(r.driver.endpoint && (r.driver.executable || r.driver.args?.length)),
  async probe(reg, cwd, environment, scope) {
    const key = canonicalJson([reg.instanceId, reg.version]);
    const register = scope?.onClose;
    const services = (register && owners.get(register)) ?? new Map<string, ServiceOwner>();
    const priorOwner = services.get(key);
    const owner =
      priorOwner ??
      new ServiceOwner({
        cwd,
        environment,
        endpoint: reg.driver.endpoint,
        executable: reg.driver.executable ?? "opencode",
        args: reg.driver.args ?? [],
      });
    if (register && !priorOwner) {
      owners.set(register, services);
      services.set(key, owner);
      register(async () => {
        services.delete(key);
        await owner.stop();
      });
    }
    const instance = { family: "opencode" as const, instanceId: reg.instanceId };
    async function discover(prior?: FamilyProbe): Promise<FamilyProbe> {
      let available = false,
        version: string | null = null;
      try {
        const lease = await owner.borrow();
        try {
          version = (await lease.value.info()).version;
          available = /^2\./.test(version);
        } finally {
          await lease.release();
        }
      } catch {
        /* Keep unavailable installations visible to refresh. */
      }
      const d = declaration(
        available,
        Date.now(),
        reg.permission.ceiling,
        prior?.declaration.version ?? 1,
      );
      if (prior && !Bun.deepEquals(prior.declaration.matrix, d.matrix)) d.version++;
      const probe: FamilyProbe = {
        declaration: d,
        canStartWithUnknownAccountAndModel: true,
        binaryVersion: version,
        models: null,
        compatibilityAdvisory: available ? null : "unsupported",
        versionAdvisory: null,
        retryAt: Date.now() + 60000,
        // The identity a saved session resumes under: who runs it and where its history lives.
        // The configuration version is left out, so saving the instance again (a new name,
        // model or permission ceiling) leaves its threads resumable.
        bindingContext: canonicalJson({
          instance: reg.instanceId,
          credential: reg.credential,
          endpoint: reg.driver.endpoint,
          configurationRoot: reg.driver.configurationRoot,
          historyRoot: reg.driver.historyRoot,
          cwd,
        }),
        selectModel: (model) =>
          available && (!model || (model.id === "default" && !Object.keys(model.options).length))
            ? { id: "default", options: {} }
            : null,
        driver: (epoch) =>
          bindExecutorAdapter(
            instance,
            createOpenCodeAdapter({
              owner,
              cwd,
              instance,
              declaration: d,
              previousEpoch: epoch,
              permission: reg.permission,
            }),
            (handle) => ({
              processId: () => handle.lease.value.child?.pid ?? null,
            }),
          ),
        refresh: () => discover(probe),
      };
      return probe;
    }
    return discover();
  },
};
