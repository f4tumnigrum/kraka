// The entry a test hands to the project service in place of the daemon: it runs one internal worker task.
import { runWorktreeWorker, worktreeWorkerCommand } from "@kraka/environment";

if (process.argv[2] !== worktreeWorkerCommand) throw Error("Expected an internal worker task");
await runWorktreeWorker(process.argv[3]);
