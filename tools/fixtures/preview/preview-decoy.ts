// Runs inside the phone's network namespace. Its listener answers on the phone's own loopback,
// on the port the environment service uses on the environment's loopback.
import { createServer } from "node:http";
import { rm } from "node:fs/promises";

const socket = "/fixture/preview-decoy.sock";
const marker = "phone-decoy";
let requests = 0;
let listener: ReturnType<typeof Bun.serve> | undefined;
const control = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://decoy");
  try {
    if (url.pathname === "/listen") {
      const port = Number(url.searchParams.get("port"));
      if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw Error("Invalid port");
      listener?.stop(true);
      requests = 0;
      listener = Bun.serve({
        hostname: "127.0.0.1",
        port,
        fetch() {
          requests++;
          return new Response(
            `<!doctype html><title>${marker}</title><main data-marker="${marker}">${marker}</main>`,
            {
              headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
            },
          );
        },
      });
      response.end(marker);
    } else if (url.pathname === "/count") response.end(String(requests));
    else if (url.pathname === "/stop") {
      listener?.stop(true);
      listener = undefined;
      response.end("stopped");
    } else {
      response.writeHead(404);
      response.end();
    }
  } catch (error) {
    response.writeHead(409);
    response.end(String(error));
  }
});
await rm(socket, { force: true });
control.listen(socket);
process.once("SIGTERM", () => {
  listener?.stop(true);
  control.close();
});
