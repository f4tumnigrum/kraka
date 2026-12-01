import "../worktree/local-diff-browser";
import type {
  CommandId,
  CommandReceipt,
  EnvironmentId,
  ForgeReviewWriteRequest,
} from "@kraka/protocol";
import { ReviewDrafts } from "@kraka/client-runtime";

type SignedClient = {
  request(method: string, payload: unknown, commandId?: string): Promise<CommandReceipt>;
};
const key = "kraka.reviewDrafts";
const drafts = new ReviewDrafts({
  read: () => localStorage.getItem(key),
  write: (text) => localStorage.setItem(key, text),
});
async function submit(
  client: SignedClient,
  environmentId: EnvironmentId,
  commandId: CommandId,
  request: ForgeReviewWriteRequest,
) {
  drafts.keep(environmentId, commandId, request);
  const receipt = await client.request("forge.reviewWrite", request, commandId);
  return { receipt, ...drafts.settle(receipt), pending: drafts.pending(environmentId) };
}
Object.assign(globalThis, {
  ReviewPage: { submit, pending: (environmentId: EnvironmentId) => drafts.pending(environmentId) },
});
export type ReviewPage = { submit: typeof submit; pending: typeof drafts.pending };
