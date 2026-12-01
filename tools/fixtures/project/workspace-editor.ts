// The test editor: record the invocation the host actually made, signal it, and exit.
import { appendFileSync } from "node:fs";
import { connect } from "node:net";

const [ledgerFlag, ledger, signalFlag, port, ...location] = process.argv.slice(2);
if (ledgerFlag !== "--ledger" || !ledger || signalFlag !== "--signal" || !port)
  throw Error("Expected --ledger FILE --signal PORT PATH LINE COLUMN");
const record =
  JSON.stringify({
    executable: process.execPath,
    argv: process.argv.slice(1),
    cwd: process.cwd(),
    path: location[0],
    line: location[1],
    column: location[2],
  }) + "\n";
appendFileSync(ledger, record);
const socket = connect(Number(port), "127.0.0.1", () => socket.end(record));
