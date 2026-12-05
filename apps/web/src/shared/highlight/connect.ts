import type { Connect } from "./client";
import type { HighlightReply, HighlightRequest } from "./engine";

interface ScriptPolicy {
  readonly createScriptURL: (url: string) => string;
}

interface PolicyFactory {
  readonly createPolicy: (
    name: string,
    rules: { readonly createScriptURL: (url: string) => string },
  ) => ScriptPolicy;
}

function trusted(url: string): string {
  const factory = (globalThis as { readonly trustedTypes?: PolicyFactory }).trustedTypes;
  if (factory === undefined) {
    return url;
  }
  return factory
    .createPolicy("kraka-highlighter", {
      createScriptURL: (asked) => {
        if (asked !== url) {
          throw new TypeError("only the highlighter may be started as a worker");
        }
        return asked;
      },
    })
    .createScriptURL(url);
}

const inWorker: Connect = (deliver, failed) => {
  const waiting: HighlightRequest[] = [];
  let worker: Worker | null = null;
  let open = true;
  Promise.resolve({ default: new URL("/highlight-worker.js", document.baseURI).href }).then(
    ({ default: url }) => {
      if (!open) {
        return;
      }
      try {
        const started = new Worker(trusted(url), { type: "module", name: "highlighter" });
        started.addEventListener("message", (event: MessageEvent<HighlightReply>) => {
          deliver(event.data);
        });
        started.addEventListener("error", failed);
        started.addEventListener("messageerror", failed);
        worker = started;
        for (const request of waiting.splice(0)) {
          started.postMessage(request);
        }
      } catch {
        failed();
      }
    },
    () => {
      failed();
    },
  );
  return {
    post: (request) => {
      if (worker === null) {
        waiting.push(request);
      } else {
        worker.postMessage(request);
      }
    },
    close: () => {
      open = false;
      worker?.terminate();
    },
  };
};

export const connect: Connect | null = typeof Worker === "function" ? inWorker : null;
