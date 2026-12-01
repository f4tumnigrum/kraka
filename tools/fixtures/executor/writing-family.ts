import * as v from "valibot";
import type {
  AdapterCallResult,
  ExecutorDriver,
  ExecutorFamily,
  FamilyProbe,
  InstanceServiceResult,
} from "@kraka/environment";
import { ModelCatalogSchema } from "@kraka/protocol";
import { toolFamily } from "../../../packages/adapter-replay/testing/executor-tool-family";

const reply = v.variant("kind", [
  v.object({ kind: v.literal("text"), text: v.string() }),
  v.object({
    kind: v.literal("rejected"),
    reason: v.picklist(["operationRejected", "usageLimited", "notAuthenticated"]),
    message: v.string(),
  }),
]);

/**
 * A coding executor that also declares the separate text service. Its catalog and every generated text
 * come from the local peer named by the registration's endpoint, so the test sees each inbound request.
 */
export async function writingFamily(publish: (event: object) => void): Promise<ExecutorFamily> {
  const base = await toolFamily(publish);
  const withText = (peer: string, id: string, driver: ExecutorDriver): ExecutorDriver => ({
    ...driver,
    async invokeInstance(permit, command) {
      if (command.capability !== "generateText") return driver.invokeInstance(permit, command);
      if (permit.stillAllowed?.() === false)
        return { kind: "rejected", reason: "invalidCapabilitySnapshot", message: null };
      const { task, model, prompt } = command.request;
      // A failed connection throws: the caller cannot tell whether the peer ran the request.
      const response = await fetch(new URL(`${id}/generate`, peer), {
        method: "POST",
        body: JSON.stringify({ task, model, prompt, deliveryId: command.deliveryId }),
      });
      if (!response.ok) throw Error("Writing peer failed");
      const answer = v.parse(reply, await response.json());
      const result =
        answer.kind === "text"
          ? {
              kind: "ok" as const,
              value: { kind: "service" as const, result: { text: answer.text } },
            }
          : { kind: "rejected" as const, reason: answer.reason, message: answer.message };
      // The capability check narrows the command, not the generic result type that follows from it.
      return result as AdapterCallResult<InstanceServiceResult<typeof command>>;
    },
  });
  return {
    ...base,
    supports: (reg) => reg.driver.endpoint !== null,
    async probe(reg, ...rest) {
      const peer = reg.driver.endpoint;
      if (!peer) throw Error("The writing fixture needs its peer");
      const probe = await base.probe(reg, ...rest);
      const discover = async (): Promise<FamilyProbe> => {
        const response = await fetch(new URL(`${reg.instanceId}/models`, peer));
        const models = v.parse(ModelCatalogSchema, await response.json());
        return {
          ...probe,
          declaration: { ...probe.declaration, textGeneration: { kind: "native" } },
          models,
          refresh: discover,
          driver: (epoch) => withText(peer, reg.instanceId, probe.driver(epoch)),
        };
      };
      return discover();
    },
  };
}
