export interface Point {
  readonly x: number;
  readonly y: number;
}

export function curve(points: readonly Point[]): string {
  const first = points[0];
  if (first === undefined) {
    return "";
  }
  const slopes = points.map((point, index) => {
    const before = points[index - 1];
    const after = points[index + 1];
    const into = before === undefined ? null : (point.y - before.y) / (point.x - before.x);
    const out = after === undefined ? null : (after.y - point.y) / (after.x - point.x);
    if (into === null || out === null) {
      return into ?? out ?? 0;
    }
    return into * out <= 0 ? 0 : (2 * into * out) / (into + out);
  });
  let path = `M${String(first.x)},${String(first.y)}`;
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    if (from === undefined || to === undefined) {
      continue;
    }
    const third = (to.x - from.x) / 3;
    const lead = from.y + (slopes[index - 1] ?? 0) * third;
    const trail = to.y - (slopes[index] ?? 0) * third;
    path += `C${String(from.x + third)},${String(lead)} ${String(to.x - third)},${String(trail)} ${String(to.x)},${String(to.y)}`;
  }
  return path;
}

export function ceiling(peak: number): { readonly top: number; readonly ticks: readonly number[] } {
  if (peak <= 0) {
    return { top: 1, ticks: [] };
  }
  const rough = peak / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((unit) => unit * power).find((unit) => unit >= rough) ?? rough;
  const count = Math.ceil(peak / step);
  return {
    top: count * step,
    ticks: Array.from({ length: count }, (_, index) => (index + 1) * step),
  };
}
