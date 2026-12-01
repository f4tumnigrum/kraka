import * as v from "valibot";
import { WritingTaskSchema } from "@kraka/protocol";
import { Journal } from "../shared/journal";

const inbound = v.object({
  task: WritingTaskSchema,
  model: v.object({ id: v.string(), options: v.record(v.string(), v.unknown()) }),
  prompt: v.string(),
  deliveryId: v.string(),
});
export type WritingCall = v.InferOutput<typeof inbound> & { instance: string };
type Catalog = readonly {
  id: string;
  slug: string;
  displayName: string;
  isDefault: boolean;
  options: object;
  unavailableReason?: string;
}[];

/**
 * The deterministic text service. It records what actually arrives, can hold one reply until the
 * test releases it, and can refuse a model its catalog still lists. Nothing here calls a model.
 */
export function writingPeer(catalogs: Record<string, Catalog>) {
  const ledger = new Journal<WritingCall>();
  const denied = new Set<string>();
  const holds: { matches: (call: WritingCall) => boolean; release: Promise<void> }[] = [];
  // Requests the text service has no business receiving, such as a hosted-platform write.
  let platformWrites = 0;
  const releases: (() => void)[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const [, instance, action] = new URL(request.url).pathname.split("/");
      const catalog = instance ? catalogs[instance] : undefined;
      if (catalog && action === "models" && request.method === "GET")
        return Response.json({ checkedAt: 1710000000000, models: catalog });
      if (!instance || !catalog || action !== "generate" || request.method !== "POST") {
        platformWrites++;
        return new Response(null, { status: 404 });
      }
      const call = { instance, ...v.parse(inbound, await request.json()) };
      ledger.push(call);
      const index = holds.findIndex((hold) => hold.matches(call));
      if (index >= 0) await holds.splice(index, 1)[0]?.release;
      if (denied.has(call.model.id))
        return Response.json({
          kind: "rejected",
          reason: "operationRejected",
          message: `Model ${call.model.id} is not available to this account`,
        });
      return Response.json({ kind: "text", text: writtenBy(call) });
    },
  });
  return {
    url: server.url.href,
    ledger,
    denied,
    platformWrites: () => platformWrites,
    /** Holds the next matching reply. The request is in the ledger before the hold begins. */
    hold(matches: (call: WritingCall) => boolean) {
      const gate = Promise.withResolvers<void>();
      holds.push({ matches, release: gate.promise });
      releases.push(gate.resolve);
      return () => gate.resolve();
    },
    async close() {
      for (const release of releases.splice(0)) release();
      await server.stop(true);
    },
  };
}
/** Distinct per purpose, instance, model and source, so a misrouted request cannot pass as another. */
export function writtenBy(call: Pick<WritingCall, "instance" | "task" | "model" | "prompt">) {
  const source = call.prompt.slice(call.prompt.indexOf("\n\n") + 2);
  return `${call.task} from ${call.instance}/${call.model.id}\n\n${source.length} characters of source`;
}
