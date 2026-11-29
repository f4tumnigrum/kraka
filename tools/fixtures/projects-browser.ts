import { isSettledProjectCreation, type ProjectCreation } from "@kraka/protocol";
import { signP256 } from "@kraka/protocol/web-crypto";
import { connectGitClient } from "../../packages/cli-client/src/git-client";
import type { FixtureCredentials } from "./local-diff-browser";

type Client = Awaited<ReturnType<typeof connectGitClient>>;
type Watch = { records: ProjectCreation[]; settled: Promise<ProjectCreation> };
const watches = new Map<string, Watch>();
/** Every business call of a case goes through this page's signed session. */
async function connect(input: FixtureCredentials) {
  const key = await crypto.subtle.importKey(
    "jwk",
    input.privateKey,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  return connectGitClient(input.url, { ...input, sign: (s) => signP256(key, s) }, () => {});
}
/**
 * The listener for one operation, keyed by the command that will create it. It is installed
 * before that command is sent: the first read waits on the environment for the record to exist.
 */
function watch(client: Client, operationId: string) {
  const records: ProjectCreation[] = [];
  const settled = (async () => {
    for (let after: number | null = null, unanswered = 0; ; ) {
      const receipt = await client.request("project.creation", {
        operationId,
        after,
        waitMs: 20_000,
      });
      if (receipt.kind !== "accepted" || receipt.result.kind !== "projectCreation") {
        if (after !== null || ++unanswered > 3)
          throw Error("Project creation unreadable: " + JSON.stringify(receipt));
        continue;
      }
      const { creation } = receipt.result;
      if (creation.sequence !== after) records.push(creation);
      if (isSettledProjectCreation(creation.state)) return creation;
      after = creation.sequence;
    }
  })();
  // The test awaits it later. Until then a failure must not count as unhandled.
  settled.catch(() => {});
  watches.set(operationId, { records, settled });
}
async function settled(operationId: string) {
  const entry = watches.get(operationId);
  if (!entry) throw Error("No listener for " + operationId);
  await entry.settled;
  return entry.records;
}
Object.assign(globalThis, { S53Client: { connect, watch, settled } });
