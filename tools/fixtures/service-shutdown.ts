import { linkSymbols } from "bun:ffi";
import { watch, type FSWatcher } from "node:fs";
import { serviceSpec } from "../../packages/daemon/src/service/host";
import {
  dispatchWindowsService,
  serviceControlHandler,
} from "../../packages/daemon/src/service/windows-dispatch";

// ControlService cannot send SERVICE_CONTROL_SHUTDOWN. Only the fixture executable
// can deliver it to the registered native callback without shutting down the VM.
export async function runShutdownFixture(directory: string) {
  let watcher: FSWatcher | undefined;
  try {
    await dispatchWindowsService(await serviceSpec(directory), (handle, failed) => {
      const callback = serviceControlHandler(handle, failed);
      const address = callback.ptr;
      if (!address) throw Error("Missing fixture HandlerEx");
      const { symbols } = linkSymbols({
        handler: { ptr: address, args: ["u32", "u32", "ptr", "ptr"], returns: "u32" },
      });
      watcher = watch(directory, (_, file) => {
        if (file !== "fixture-deliver-shutdown") return;
        watcher?.close();
        symbols.handler(5, 0, null, null);
      });
      return callback;
    });
  } finally {
    watcher?.close();
  }
}
