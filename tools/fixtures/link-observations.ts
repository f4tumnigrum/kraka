import { app } from "electron";
import type { EventEmitter } from "node:events";

// Loaded into the main process before the product's own entry. It keeps every private host
// observation from process start, so a test that attaches later still reads the first ones.
const records: unknown[] = [];
Reflect.set(globalThis, "krakaHostObservations", records);
// The typed overloads of `app.on` list Electron's own events only.
(app as unknown as EventEmitter).on("kraka:host-observation", (record: unknown) =>
  records.push(record),
);
