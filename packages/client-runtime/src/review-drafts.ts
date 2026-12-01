import * as v from "valibot";
import {
  CommandIdSchema,
  EnvironmentIdSchema,
  ForgeReviewWriteRequestSchema,
  type CommandId,
  type CommandReceipt,
  type EnvironmentId,
  type ForgeReviewWriteRequest,
} from "@kraka/protocol";

export interface ReviewDraftStorage {
  read(): string | null;
  write(text: string): void;
}
const draft = v.strictObject({
  environmentId: EnvironmentIdSchema,
  commandId: CommandIdSchema,
  request: ForgeReviewWriteRequestSchema,
  delivery: v.picklist(["unsent", "unknown"]),
  platformIds: v.array(v.string()),
});
export type ReviewDraft = v.InferOutput<typeof draft>;

export class ReviewDrafts {
  constructor(private readonly storage: ReviewDraftStorage) {}

  private load(): ReviewDraft[] {
    try {
      const parsed = v.safeParse(v.array(draft), JSON.parse(this.storage.read() ?? "[]"));
      return parsed.success ? parsed.output : [];
    } catch {
      return [];
    }
  }
  private save(drafts: ReviewDraft[]) {
    this.storage.write(JSON.stringify(drafts));
  }
  keep(
    environmentId: EnvironmentId,
    commandId: CommandId,
    request: ForgeReviewWriteRequest,
  ): ReviewDraft {
    const drafts = this.load();
    const held = drafts.find((row) => row.commandId === commandId);
    if (held) return held;
    const kept = v.parse(draft, {
      environmentId,
      commandId,
      request,
      delivery: "unsent",
      platformIds: [],
    });
    this.save([...drafts, kept]);
    return kept;
  }
  pending(environmentId?: EnvironmentId): ReviewDraft[] {
    return this.load().filter(
      (row) => environmentId === undefined || row.environmentId === environmentId,
    );
  }
  settle(receipt: CommandReceipt): { released: boolean; draft: ReviewDraft | null } {
    const drafts = this.load();
    const held = drafts.find((row) => row.commandId === receipt.commandId) ?? null;
    if (!held || receipt.kind !== "accepted" || receipt.result.kind !== "forgeReviewWrite")
      return { released: false, draft: held };
    const { write } = receipt.result;
    if (write.kind === "published") {
      this.save(drafts.filter((row) => row !== held));
      return { released: true, draft: held };
    }
    if (write.kind !== "deliveryUnknown") return { released: false, draft: held };
    const waiting: ReviewDraft = { ...held, delivery: "unknown", platformIds: write.platformIds };
    this.save(drafts.map((row) => (row === held ? waiting : row)));
    return { released: false, draft: waiting };
  }
  discard(commandId: CommandId) {
    this.save(this.load().filter((row) => row.commandId !== commandId));
  }
}
