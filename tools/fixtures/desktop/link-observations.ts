import { app } from "electron";
import type { EventEmitter } from "node:events";

const records: unknown[] = [];
Reflect.set(globalThis, "krakaLinkObservations", records);
(app as unknown as EventEmitter).on("kraka:link-observation", (record: unknown) =>
  records.push(record),
);
