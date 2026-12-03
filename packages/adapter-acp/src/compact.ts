import type { AdapterFamily } from "@kraka/protocol";
import type { ActionPermit, AdapterSessionBinding } from "@kraka/environment";
import type { AcpCommand } from "./native";
import { manualCompactMethod, type AcpNegotiation } from "./negotiation";

export type ManualCompactPlan =
  | {
      kind: "native";
      method: typeof manualCompactMethod;
      condition: { sessionId: string };
      instructions: string | null;
    }
  | {
      kind: "substitute";
      loss: string;
      instructions: string | null;
    }
  | { kind: "refused"; reason: "unsupported" | "invalidState"; message: string };

export function planManualCompact(input: {
  binding: AdapterSessionBinding;
  permit: Pick<
    ActionPermit<AdapterFamily, "compactContext">,
    "instanceId" | "capability" | "support"
  >;
  commands: readonly AcpCommand[];
  extension: AcpNegotiation["manualCompact"];
  instructions: string | null;
  selectedFallback: "summaryHandoff" | null;
}): ManualCompactPlan {
  const { binding, permit, commands, extension, instructions, selectedFallback } = input;
  const refused = (reason: "unsupported" | "invalidState", message: string) =>
    ({ kind: "refused", reason, message }) as const;
  if (permit.capability !== "compactContext" || permit.instanceId !== binding.instanceId)
    return refused("invalidState", "The permit does not cover compaction on this instance.");
  if (!binding.nativeSessionId)
    return refused("invalidState", "No native session is bound to compact.");
  if (extension) {
    if (instructions !== null && !extension.instructions)
      return refused(
        "unsupported",
        "The peer's manual compaction takes no instructions. Retry without them.",
      );
    return {
      kind: "native",
      method: manualCompactMethod,
      condition: { sessionId: binding.nativeSessionId },
      instructions,
    };
  }
  if (selectedFallback === "summaryHandoff" && permit.support.kind === "substitute")
    return {
      kind: "substitute",
      loss: "A new session starts from a summary of the visible messages. The peer's hidden context and tool state stay in the old session.",
      instructions,
    };
  const listed = commands.find((command) => /compact/i.test(command.name));
  return refused(
    "unsupported",
    listed
      ? `The peer lists a /${listed.name} command, but nothing ties its result to one compaction, so its completion cannot be verified.`
      : "The peer advertises no manual compaction with a verifiable completion.",
  );
}
