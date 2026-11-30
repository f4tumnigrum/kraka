// TEMP: repeat the old close-on-accept navigation against the installed daemon and report every result.
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { cleanPreviewCases, startPreviewCase } from "./preview-fixture";

const rounds = Number(process.argv[2] ?? "50");
process.env.KRAKA_RAW_PEER = process.argv[3] ?? "closeOnAccept";
if (process.env.KRAKA_BROWSER === "chromium")
  process.env.KRAKA_PREVIEW_CHROME ??= chromium.executablePath();
const root = await mkdtemp(join(tmpdir(), "kraka-preview-old-"));
await writeFile(
  join(root, "preview-fixture.json"),
  JSON.stringify({ marker: "kraka-preview-fixture", directory: root, caseSet: "native" }),
);
const diag = join(tmpdir(), `kraka-preview-old-diag-${process.pid}.log`);
process.env.KRAKA_PREVIEW_DIAG = diag;
const tally: Record<string, number> = {};
try {
  for (let round = 1; round <= rounds; round++) {
    await rm(diag, { force: true });
    const dir = await mkdtemp(join(root, "case-"));
    const started = performance.now();
    let outcome = "";
    try {
      const fixture = await startPreviewCase({
        dir,
        actors: ["executor", "owner"],
        page: { marker: "unused", open: false, service: false },
      });
      try {
        const opening = performance.now();
        const { settled } = await fixture.openTab(
          `http://127.0.0.1:${fixture.executor.rawPort}/`,
          fixture.executor.rawPort,
        );
        const nav = settled.navigation;
        outcome = `${nav.kind}${nav.kind === "loadFailed" ? ":" + nav.reason : ""} open=${Math.round(performance.now() - opening)}ms accepted=${fixture.executor.rawAccepted()}`;
      } finally {
        await fixture.close();
      }
    } catch (error) {
      outcome = "threw " + String(error).slice(0, 600);
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    const key = outcome.replace(/ open=.*/, "").slice(0, 60);
    tally[key] = (tally[key] ?? 0) + 1;
    const odd = !outcome.startsWith("loadFailed:network");
    if (odd || round % 25 === 0)
      console.log(`round ${round} ${Math.round(performance.now() - started)} ms ${outcome}`);
    if (odd)
      console.log(
        "---- daemon diagnostics\n" +
          (await readFile(diag, "utf8").catch(() => ""))
            .split("\n")
            .filter((l) => !l.includes(" watch "))
            .join("\n")
            .slice(-9000),
      );
  }
} finally {
  await cleanPreviewCases(root);
}
console.log(JSON.stringify(tally, null, 1));
