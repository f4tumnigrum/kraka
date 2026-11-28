import { debuglog } from "node:util";
import { dlopen } from "bun:ffi";

const { symbols: kernel } = dlopen("kernel32.dll", {
  OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
  WaitForSingleObject: { args: ["u64", "u32"], returns: "u32" },
  CloseHandle: { args: ["u64"], returns: "i32" },
  GetLastError: { args: [], returns: "u32" },
});

export function windowsProcessExited(pid: number) {
  const handle = kernel.OpenProcess(0x00100000, 0, pid); // SYNCHRONIZE
  if (handle === 0n) {
    const error = kernel.GetLastError();
    debuglog("kraka-pi")("peer=%d OpenProcess lastError=%d", pid, error);
    return error === 87;
  } // PID no longer exists.
  try {
    const wait = kernel.WaitForSingleObject(handle, 0);
    debuglog("kraka-pi")("peer=%d process wait=%d", pid, wait);
    return wait === 0; // WAIT_OBJECT_0
  } finally {
    kernel.CloseHandle(handle);
  }
}
