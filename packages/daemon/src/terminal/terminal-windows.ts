import { dlopen, ptr } from "bun:ffi";
const { symbols: k } = dlopen("kernel32.dll", {
  CreateJobObjectW: { args: ["ptr", "ptr"], returns: "u64" },
  SetInformationJobObject: { args: ["u64", "i32", "ptr", "u32"], returns: "i32" },
  AssignProcessToJobObject: { args: ["u64", "u64"], returns: "i32" },
  OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
  CloseHandle: { args: ["u64"], returns: "i32" },
  TerminateJobObject: { args: ["u64", "u32"], returns: "i32" },
  QueryInformationJobObject: { args: ["u64", "i32", "ptr", "u32", "ptr"], returns: "i32" },
});
export function ownShell(pid: number) {
  const job = k.CreateJobObjectW(null, null);
  if (!job) throw Error("Unable to create terminal job");
  try {
    const limits = Buffer.alloc(144);
    limits.writeUInt32LE(0x2000, 16);
    if (!k.SetInformationJobObject(job, 9, ptr(limits), limits.length))
      throw Error("Unable to configure terminal job");
    const shell = k.OpenProcess(0x101, 0, pid);
    if (!shell) throw Error("Unable to observe terminal process");
    try {
      if (!k.AssignProcessToJobObject(job, shell)) throw Error("Unable to own terminal process");
    } finally {
      k.CloseHandle(shell);
    }
  } catch (e) {
    k.CloseHandle(job);
    throw e;
  }
  return {
    force: () => {
      if (!k.TerminateJobObject(job, 1)) throw Error("Unable to stop terminal job");
    },
    async close() {
      const info = Buffer.alloc(48);
      try {
        if (!k.TerminateJobObject(job, 1)) throw Error("Unable to close terminal job");
        const until = performance.now() + 2000;
        do {
          if (!k.QueryInformationJobObject(job, 1, ptr(info), info.length, null))
            throw Error("Unknown terminal job status");
          if (!info.readUInt32LE(40)) return;
          await Bun.sleep(20);
        } while (performance.now() < until);
        throw Error("Terminal job exit unconfirmed");
      } finally {
        k.CloseHandle(job);
      }
    },
  };
}
