import { dlopen } from "bun:ffi";
const api = dlopen("kernel32.dll", {
  OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
  WaitForSingleObject: { args: ["u64", "u32"], returns: "u32" },
  CloseHandle: { args: ["u64"], returns: "i32" },
}).symbols;

// Retain this process object across daemon death and possible PID reuse.
export function observeExit(pid: number, timeoutMs = 4000) {
  const handle = api.OpenProcess(0x100000, 0, pid);
  if (!handle) throw Error("Cannot observe fixture process exit");
  return () => {
    try {
      if (api.WaitForSingleObject(handle, timeoutMs) !== 0)
        throw Error("Fixture process exit unconfirmed");
    } finally {
      api.CloseHandle(handle);
    }
  };
}
