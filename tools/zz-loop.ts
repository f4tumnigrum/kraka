// TEMP: repeat the preview file and print the output and daemon diagnostics of every failed round.
import { rmSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const [rounds = "10", pattern = ""] = process.argv.slice(2);
let failed = 0;
for (let round = 1; round <= Number(rounds); round++) {
  const diag = join(tmpdir(), `kraka-preview-diag-${process.pid}-${round}.log`);
  const started = Date.now();
  const child = Bun.spawn(
    [
      process.execPath,
      "test",
      "tools/development-preview.live.test.ts",
      ...(pattern ? ["-t", pattern] : []),
    ],
    {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, NO_COLOR: "1", KRAKA_PREVIEW_DIAG: diag },
    },
  );
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const lines = (out + err).split("\n").filter((line) => /^\((pass|fail)\)/.test(line));
  console.log(`round ${round} exit ${code} ${Date.now() - started} ms :: ${lines.join(" | ")}`);
  const text = existsSync(diag) ? readFileSync(diag, "utf8") : "";
  if (code !== 0 || /load failed|launch failed/.test(text)) {
    failed += code !== 0 ? 1 : 0;
    console.log(
      "---- output\n" +
        (out + err)
          .split("\n")
          .filter((l) => !/Writer startup|Checkpoint boundary/.test(l))
          .join("\n")
          .slice(-6000),
    );
    console.log("---- daemon diagnostics\n" + text.slice(-12000));
  }
  rmSync(diag, { force: true });
}
console.log(`loop finished: ${failed} failed of ${rounds}`);
process.exit(failed ? 1 : 0);
