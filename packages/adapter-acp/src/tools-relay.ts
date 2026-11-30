/** The installed program re-enters itself with this argument when a peer starts the tool server. */
export const acpToolRelayCommand = "--internal-acp-tools";
/** Holds `<loopback port>:<token>` for the listener of one session. */
export const acpToolRelayVariable = "KRAKA_ACP_TOOLS";

/**
 * Copies MCP lines between the peer's stdio and the session's loopback listener. It holds no key
 * and interprets nothing. It exits when either side closes.
 */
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
  // This call is the whole process. An open stdin must not keep it alive after the listener left.
  process.exit(0);
}
