/** The colour patch every case can find again in a capture, in CSS pixels. */
export const actionsPatch = { left: 480, top: 24, width: 160, height: 96, rgb: [200, 30, 60] };

/**
 * A page whose every observable change goes into `window.ledger` and, in the same order, to the
 * fixture service that serves it. The page never talks to anything but its own origin.
 */
export function previewActionsPage(marker: string, background: string) {
  const patch = actionsPatch;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${marker} actions</title>
<style>
body { margin: 0; padding: 8px; font: 16px sans-serif; background: ${background}; }
#patch { position: absolute; left: ${patch.left}px; top: ${patch.top}px; width: ${patch.width}px; height: ${patch.height}px; background: rgb(${patch.rgb.join(", ")}); }
#token-a { width: 80px; height: 40px; background: #dddddd; }
#target-b { width: 160px; height: 80px; margin: 8px 0; border: 2px solid #333333; }
</style>
</head>
<body>
<h1 id="heading">Preview actions</h1>
<input id="name" aria-label="Name">
<select id="color" aria-label="Color">
<option value="red">red</option>
<option value="blue">blue</option>
<option value="green">green</option>
</select>
<div id="token-a" draggable="true" aria-label="Token A">A</div>
<div id="target-b" role="region" aria-label="Target B">B</div>
<button id="counter" aria-label="Counter">Count 0</button>
<button id="ask" aria-label="Ask">Ask</button>
<p id="late" hidden></p>
<div id="patch"></div>
<script>
const ledger = [];
window.ledger = ledger;
let sending = Promise.resolve();
const record = (type, target, value) => {
  const entry = { seq: ledger.length + 1, type, target, value };
  ledger.push(entry);
  sending = sending.then(() => fetch("/event", { method: "POST", body: JSON.stringify(entry) })).catch(() => {});
};
const byId = (id) => document.getElementById(id);
byId("name").addEventListener("input", (event) => record("input", "name", event.target.value));
byId("name").addEventListener("change", (event) => record("change", "name", event.target.value));
byId("color").addEventListener("change", (event) => record("change", "color", event.target.value));
byId("token-a").addEventListener("dragstart", (event) => {
  event.dataTransfer.setData("text/plain", "token-a");
  event.dataTransfer.effectAllowed = "move";
});
byId("target-b").addEventListener("dragenter", (event) => event.preventDefault());
byId("target-b").addEventListener("dragover", (event) => event.preventDefault());
byId("target-b").addEventListener("drop", (event) => {
  event.preventDefault();
  record("drop", "target-b", event.dataTransfer.getData("text/plain"));
});
let count = 0;
byId("counter").addEventListener("click", () => {
  count++;
  byId("counter").textContent = "Count " + count;
  record("click", "counter", String(count));
});
byId("ask").addEventListener("click", () => record("prompt", "ask", prompt("Name?", "nobody")));
const loggedAt = Date.now();
console.log("fixture-console " + loggedAt);
record("ready", "page", JSON.stringify({ loggedAt, innerWidth, innerHeight, path: location.pathname + location.search }));
(async () => {
  for (;;) {
    const next = await (await fetch("/color")).text();
    document.body.style.background = next;
    record("color", "body", next);
  }
})();
</script>
</body>
</html>`;
}
