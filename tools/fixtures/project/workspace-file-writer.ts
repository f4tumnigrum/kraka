// Stands in for an executor saving a file in its checkout: write, close, then acknowledge.
import { closeSync, fsyncSync, openSync, writeSync } from "node:fs";

const [name, size, marker] = process.argv.slice(2);
const bytes = Number(size);
if (!name || !Number.isSafeInteger(bytes) || !marker || !process.send)
  throw Error("Expected NAME BYTES MARKER on a fixture channel");
const body = Buffer.alloc(bytes, "k");
body.write(marker, bytes - Buffer.byteLength(marker), "ascii");
const fd = openSync(name, "wx");
let written = 0;
while (written < body.length) written += writeSync(fd, body, written, body.length - written);
fsyncSync(fd);
closeSync(fd);
process.send({ event: "closed", cwd: process.cwd(), name, bytes: written });
process.disconnect?.();
