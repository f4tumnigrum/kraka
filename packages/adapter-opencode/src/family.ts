import {
  bindExecutorAdapter,
  type ExecutorFamily,
  type FamilyProbe,
  type CapabilityDeclaration,
} from "@kraka/environment";
import {
  CAPABILITY_IDS,
  CapabilityMatrixSchema,
  canonicalJson,
  type CapabilityId,
  type InstancePermission,
} from "@kraka/protocol";
import * as v from "valibot";
import { ServiceOwner } from "./service";
import { createOpenCodeAdapter } from "./adapter";
export function declaration(
  available: boolean,
  checkedAt: number,
  ceiling: InstancePermission["ceiling"],
  version = 1,
): CapabilityDeclaration<"opencode"> {
  const supported = new Set<CapabilityId>([
    "startSession",
    "resumeSessionAfterProcessExit",
    "submitTextInput",
    "steerCurrentRound",
    "readHistory",
    "streamResponse",
    "exposeReasoning",
    "reportToolActivity",
    "reportRoundEnd",
    "declareTransport",
    "configureWorkspace",
    "configureEnvironment",
  ]);
  const unsupported = {
    kind: "unsupported",
    reason: "No verified OpenCode operation for this configuration",
  } as const;
  const matrix = v.parse(
    CapabilityMatrixSchema,
    Object.fromEntries(
      CAPABILITY_IDS.map((id) => [
        id,
        available && supported.has(id) ? { kind: "native" } : unsupported,
      ]),
    ),
  );
  const ready = { state: available ? ("yes" as const) : ("no" as const), verifiedAt: checkedAt },
    unknown = { state: "unknown", verifiedAt: null } as const;
  const off = { support: unsupported, readReceipt: "no", accepts: [] } as const;
  return {
    family: "opencode",
    version,
    checkedAt,
    readiness: {
      configured: ready,
      installed: ready,
      authenticated: unknown,
      model: unknown,
      operation: ready,
    },
    matrix,
    input: { receipt: "proof", deduplicate: "none", query: "sameSession" },
    answer: { receipt: "none", deduplicate: "none", query: "none" },
    steering: {
      queueNext: off,
      restartCurrent: off,
      insertCurrent: { support: matrix.steerCurrentRound, accepts: ["text"], readReceipt: "yes" },
    },
    requests: {
      question: { afterSessionLoss: "notResumable" },
      approval: { afterSessionLoss: "notResumable" },
    },
    permission: {
      enforcement: "native",
      changeEffective: "restart",
      modes: !available
        ? []
        : ceiling === "open"
          ? ["ask", "edits", "open"]
          : ceiling === "edits"
            ? ["ask", "edits"]
            : ["ask"],
    },
    endReasons: ["completed", "failed", "stopped", "superseded", "unknown"],
    childWork: "unsupported",
  };
}
export const opencodeFamily: ExecutorFamily = {
  family: "opencode",
  supports: (r) =>
    !!(r.driver.endpoint || r.driver.executable) &&
    !(r.driver.endpoint && (r.driver.executable || r.driver.args?.length)),
  async probe(reg, cwd, environment, scope) {
    const owner = new ServiceOwner({
      cwd,
      environment,
      endpoint: reg.driver.endpoint,
      executable: reg.driver.executable ?? "opencode",
      args: reg.driver.args ?? [],
    });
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
        bindingContext: canonicalJson([reg.instanceId, reg.version, reg.credential, cwd]),
        selectModel: (model) =>
          available && (!model || (model.id === "default" && !Object.keys(model.options).length))
            ? { id: "default", options: {} }
            : null,
        driver: (epoch) =>
          bindExecutorAdapter(
            instance,
            createOpenCodeAdapter({
              owner,
              instance,
              declaration: d,
              previousEpoch: epoch,
              permission: reg.permission,
            }),
          ),
        refresh: () => discover(probe),
      };
      return probe;
    }
    scope?.onClose?.(() => owner.stop());
    return discover();
  },
};
