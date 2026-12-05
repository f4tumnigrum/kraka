import { freemem, totalmem } from "node:os";

async function darwinAvailable() {
  const child = Bun.spawn(["/usr/sbin/sysctl", "-n", "kern.memorystatus_level"], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const [code, text] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  const level = Number(text.trim());
  return code === 0 && text.trim() !== "" && level >= 0 && level <= 100
    ? (level / 100) * totalmem()
    : null;
}

async function linuxAvailable() {
  const text = await Bun.file("/proc/meminfo")
    .text()
    .catch(() => "");
  const kilobytes = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(text)?.[1];
  return kilobytes === undefined ? null : Number(kilobytes) * 1024;
}

export async function availableMemory(): Promise<number> {
  const measured =
    process.platform === "darwin"
      ? await darwinAvailable().catch(() => null)
      : process.platform === "linux"
        ? await linuxAvailable()
        : null;
  return measured ?? freemem();
}
