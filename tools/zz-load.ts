// TEMP: occupies cores for a bounded time, then every process ends by itself.
const [workers = "8", seconds = "60", role] = process.argv.slice(2);
const until = Date.now() + Number(seconds) * 1000;
if (role === "spin") while (Date.now() < until) for (let i = 0; i < 1e6; i++) Math.sqrt(i);
else {
  const children = Array.from({ length: Number(workers) }, () =>
    Bun.spawn([process.execPath, import.meta.path, "0", seconds, "spin"], {
      stdio: ["ignore", "ignore", "ignore"],
    }),
  );
  await Promise.all(children.map((child) => child.exited));
}
