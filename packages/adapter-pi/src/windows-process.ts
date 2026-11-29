import { dlopen, ptr } from "bun:ffi";
import { debuglog } from "node:util";

const debug = debuglog("kraka-pi");
const { symbols: kernel } = dlopen("kernel32.dll", {
  OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
  WaitForSingleObject: { args: ["u64", "u32"], returns: "u32" },
  CloseHandle: { args: ["u64"], returns: "i32" },
  GetLastError: { args: [], returns: "u32" },
});
const { symbols: nt } = dlopen("ntdll.dll", {
  NtQueryInformationProcess: { args: ["u64", "u32", "ptr", "u32", "ptr"], returns: "u32" },
});

export function trackWindowsProcess(pid: number) {
  // SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION. Keep the original process object across EOF.
  const handle = kernel.OpenProcess(0x00101000, 0, pid);
  if (!handle) throw Error(`OpenProcess failed (${kernel.GetLastError()})`);
  return {
    exiting() {
      const wait = kernel.WaitForSingleObject(handle, 0);
      if (wait === 0) {
        debug("peer=%d process object signaled", pid);
        return true;
      }
      // Win64 PROCESS_EXTENDED_BASIC_INFORMATION: Size, BasicInfo (48 bytes), Flags, padding.
      const info = Buffer.alloc(64);
      info.writeBigUInt64LE(BigInt(info.length));
      const status = nt.NtQueryInformationProcess(handle, 0, ptr(info), info.length, null);
      const exitStatus = info.readUInt32LE(8);
      const deleting = (info.readUInt32LE(56) & 4) !== 0;
      debug(
        "peer=%d process wait=%d NTSTATUS=%d exitStatus=%d deleting=%s",
        pid,
        wait,
        status,
        exitStatus,
        deleting,
      );
      // STATUS_PROCESS_IS_TERMINATING, or a committed exit status / IsProcessDeleting before signaling.
      return status === 0xc000010a || (status === 0 && (exitStatus !== 259 || deleting));
    },
    close() {
      kernel.CloseHandle(handle);
    },
  };
}
