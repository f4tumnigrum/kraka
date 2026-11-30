// An owner that dies at a chosen point of one clone, leaving the operation for the next writer to settle.
import * as v from "valibot";
import { openStore, openWriter } from "@kraka/environment";
import { CommandIdSchema, HostInstanceIdSchema, PrincipalIdSchema } from "@kraka/protocol";

const options = v.parse(
  v.strictObject({
    state: v.string(),
    source: v.string(),
    destination: v.string(),
    operationId: CommandIdSchema,
    helper: v.array(v.string()),
    cloneOptions: v.array(v.string()),
    /**
     * `childStarted`: die once the helper's identity is committed, before Git may write.
     * `transfer`: report the first published progress, then wait. When the test ends this
     * process's input, kill the helper's whole group, so Git cannot remove what it wrote, and die.
     * The test sends that only after the relay holds the pack. POSIX only.
     */
    at: v.picklist(["childStarted", "transfer"]),
  }),
  JSON.parse(process.argv[2] ?? "null"),
);
const lock = await openWriter(
  options.state,
  v.parse(HostInstanceIdSchema, crypto.randomUUID()),
  performance.now() + 5000,
);
if (lock.kind !== "writer") throw Error("Crash fixture needs the writer lock");
const store = openStore(lock.lease);
const service = store.services.projects;
service.helper = options.helper;
service.cloneOptions = options.cloneOptions;
let reported = false;
service.hook = (point) => {
  if (options.at === "childStarted" && point === "childStarted")
    process.kill(process.pid, "SIGKILL");
  if (options.at === "transfer" && point === "progress" && !reported) {
    reported = true;
    process.stdout.write("progress\n");
  }
};
if (options.at === "transfer")
  void (async () => {
    for await (const _ of Bun.stdin.stream()) {
      // Only the end of the input is a command.
    }
    const row = store.db
      .query<{ pid: number }, [string]>(
        "SELECT json_extract(data,'$.clone.child.pid') AS pid FROM project_creations WHERE id=?",
      )
      .get(options.operationId);
    if (!row?.pid) throw Error("Clone helper was not recorded");
    process.kill(-row.pid, "SIGKILL");
    process.kill(process.pid, "SIGKILL");
  })();
const receipt = service.clone(
  {
    actor: {
      id: v.parse(PrincipalIdSchema, "owner"),
      environmentId: lock.lease.environmentId,
      allows: () => true,
    },
    commandId: options.operationId,
    transaction: store,
  },
  { source: options.source, destination: options.destination },
);
if (receipt.kind !== "accepted") throw Error("Clone was refused: " + JSON.stringify(receipt));
