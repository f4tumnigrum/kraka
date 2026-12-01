import { isSettledProjectCreation, type ProjectCreation } from "@kraka/protocol";
import { connectPage, type FixtureCredentials } from "../browser/page-client";

type Client = Awaited<ReturnType<typeof connectPage>>;
type Watch = { records: ProjectCreation[]; settled: Promise<ProjectCreation> };
const watches = new Map<string, Watch>();
function connect(input: FixtureCredentials) {
  return connectPage(input);
}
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
