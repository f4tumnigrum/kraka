import { dlopen, ptr } from "bun:ffi";
const api = dlopen("kernel32.dll", {
  GetStdHandle: { args: ["i32"], returns: "u64" },
  GetConsoleScreenBufferInfo: { args: ["u64", "ptr"], returns: "i32" },
}).symbols;

export function consoleGrid(): [cols: number, rows: number] {
  const info = new Uint8Array(22);
  if (!api.GetConsoleScreenBufferInfo(api.GetStdHandle(-11), ptr(info)))
    throw Error("Console window size unavailable");
  const view = new DataView(info.buffer);
  const side = (offset: number) => view.getInt16(offset, true);
  return [side(14) - side(10) + 1, side(16) - side(12) + 1];
}
