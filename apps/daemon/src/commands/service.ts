import { parseArgs } from "node:util";
import { stateDirectoryOf } from "@kraka/client-runtime/state-directory";
import { realpath } from "node:fs/promises";
import { createInterface } from "node:readline";
import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import { startForeground } from "../host/foreground";
import { serviceSpec, hostService, nativeService, serviceStatus } from "../service/host";
export function serviceCommand(action: "install" | "status" | "repair" | "start" | "worker") {
  return async (args: string[]) => {
    const { values } = parseArgs({
      args,
      options: {
        "state-dir": { type: "string" },
        json: { type: "boolean" },
        ...(action === "install" && process.platform === "win32"
          ? { "credential-file": { type: "string" as const } }
          : {}),
      },
    });
    const dir = stateDirectoryOf(values["state-dir"]);
    if (action === "status") {
      console.log(JSON.stringify(await serviceStatus({ stateDirectory: dir })));
      return;
    }
    const spec = await serviceSpec(dir);
    const selected = await readActiveRelease(spec.root);
    if (action === "start" || action === "worker") {
      if (process.platform === "win32" && action === "start") {
        await (await import("../service/windows-dispatch")).dispatchWindowsService(spec);
        return;
      }
      const manager = await nativeService(spec).inspect();
      if (
        manager.kind !== "owned" ||
        !manager.valid ||
        (action === "worker"
          ? process.platform !== "win32" || manager.managerPid !== process.ppid
          : manager.process !== process.pid) ||
        (await realpath(process.execPath)) !== selected.executable
      )
        throw Error("Service process does not match its registration");
      const close = await startForeground(dir, "service", spec.root);
      if (!close) throw Error("A different process owns this state directory");
      if (action === "worker") {
        const input = createInterface({ input: process.stdin });
        input.once("line", (line) => {
          if (line === "stop-owned") input.close();
        });
        input.once("close", () => void close());
      }
      return;
    }
    const port = hostService(
      spec,
      typeof values["credential-file"] === "string" ? values["credential-file"] : undefined,
    );
    const change = await port[action]();
    if (change.status.state === "broken" || change.status.state === "absent") process.exitCode = 1;
    else if (action === "install" || change.result === "repaired") {
      const started = await port.requestStart({
        stateDirectory: spec.stateDirectory,
        expectedVersion: selected.version,
      });
      console.log(JSON.stringify({ ...change, ...started, registration: change.result }));
      return;
    }
    console.log(JSON.stringify(change));
  };
}
