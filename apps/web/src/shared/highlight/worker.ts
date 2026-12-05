import { HighlightEngine, type HighlightRequest } from "./engine";

const engine = new HighlightEngine((reply) => {
  postMessage(reply);
}, 12);

addEventListener("message", (event: MessageEvent<HighlightRequest>) => {
  engine.accept(event.data);
});
