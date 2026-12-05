export const acpToolRelayCommand = "--internal-acp-tools";
export const acpToolRelayVariable = "KRAKA_ACP_TOOLS";

export async function runAcpToolRelay(address = process.env[acpToolRelayVariable]) {
  const [port, token] = (address ?? "").split(":");
  if (!port || !token || !/^\d+$/.test(port)) throw Error("Missing ACP tool listener");
  const closed = Promise.withResolvers<void>();
  const socket = await Bun.connect({
    hostname: "127.0.0.1",
    port: Number(port),
    socket: {
      data(_socket, chunk) {
        process.stdout.write(chunk);
      },
      close: () => closed.resolve(),
      error: () => closed.resolve(),
    },
  });
  socket.write(token + "\n");
  const copy = (async () => {
    for await (const chunk of Bun.stdin.stream()) {
      socket.write(chunk);
      socket.flush();
    }
  })().catch(() => {});
  await Promise.race([copy, closed.promise]);
  socket.end();
  process.exit(0);
}
