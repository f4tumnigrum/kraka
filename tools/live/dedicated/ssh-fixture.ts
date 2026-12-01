import { parseArgs } from "node:util";
import { sshFixture, sshFixtureDown, sshFixtureUp } from "../../fixtures/ssh/ssh-host";

// Test only. `up` prepares a disposable loopback SSH host in DIR and prints its listening event.
// `check` fails unless the manifest and its endpoint are present. `down` stops what `up` started
// and deletes DIR. Keys, known hosts and the agent socket never leave DIR.
if (import.meta.main) {
  const [action, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: { dir: { type: "string" } } });
  if (!values.dir) throw Error("Expected --dir DIR");
  if (action === "up") console.log(JSON.stringify(await sshFixtureUp(values.dir)));
  else if (action === "check") console.log(JSON.stringify((await sshFixture(values.dir)).manifest));
  else if (action === "down") await sshFixtureDown(values.dir);
  else throw Error("Expected up, check or down");
}
