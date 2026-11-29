// Windows owns real machine shutdown. Exercise its control code from a second thread in CI.
import { Worker } from "node:worker_threads";
import { once } from "node:events";
import { channel } from "node:diagnostics_channel";
import { serviceControlHandler } from "../../packages/daemon/src/service/windows-dispatch";
import { within } from "./replay-process";

if (process.platform !== "win32") throw Error("Windows SCM callback check requires Windows");
const received = Promise.withResolvers<void>();
const observed: number[] = [];
const expected = [0, 0, 120];
const controls = [1, 5, 128];
const callback = serviceControlHandler(
  (code) => console.info("Handled Windows service control", code),
  received.reject,
);
const receipt = (event: unknown) => {
  if (event && typeof event === "object" && "code" in event && typeof event.code === "number") {
    observed.push(event.code);
    if (observed.length === controls.length) received.resolve();
  }
};
const events = channel("kraka.service-manager");
events.subscribe(receipt);
const nativeCaller = new Worker(
  `
  const {parentPort,workerData}=require("node:worker_threads");
  const {linkSymbols}=require("bun:ffi");
  const {symbols}=linkSymbols({control:{ptr:workerData.address,args:["u32","u32","ptr","ptr"],returns:"u32"}});
  parentPort.postMessage(workerData.controls.map(code=>symbols.control(code,0,null,null)));
`,
  { eval: true, workerData: { address: callback.ptr, controls } },
);
try {
  const [[actual]] = await within(
    Promise.all([once(nativeCaller, "message"), received.promise, once(nativeCaller, "exit")]),
    15000,
    "HandlerEx control delivery",
  );
  console.info(JSON.stringify({ bun: Bun.version, observed, expected, actual }));
  if (!Bun.deepEquals(observed, controls) || !Bun.deepEquals(actual, expected))
    throw Error(
      "HandlerEx return mismatch: expected " +
        JSON.stringify(expected) +
        ", received " +
        JSON.stringify(actual),
    );
} finally {
  await nativeCaller.terminate();
  events.unsubscribe(receipt);
  callback.close();
}
