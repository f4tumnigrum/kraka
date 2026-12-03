export interface ValueAxis {
  readonly top: number;
  readonly ticks: readonly number[];
  readonly decimals: number;
}

function rounded(value: number, decimals: number): number {
  return Number(value.toFixed(Math.min(20, decimals)));
}

export function valueAxis(peak: number, wanted = 4): ValueAxis {
  if (!Number.isFinite(peak) || peak <= 0) {
    return { top: 1, ticks: [], decimals: 0 };
  }
  const rough = peak / wanted;
  const exponent = Math.floor(Math.log10(rough));
  const power = 10 ** exponent;
  const unit = [1, 2, 2.5, 5, 10].find((step) => step * power >= rough * (1 - 1e-9)) ?? 10;
  const step = unit * power;
  const fraction = unit === 2.5 ? 1 : 0;
  const decimals = Math.max(0, fraction - exponent);
  const count = Math.max(1, Math.ceil(peak / step - 1e-9));
  const ticks = Array.from({ length: count }, (_, index) => rounded((index + 1) * step, decimals));
  return { top: rounded(count * step, decimals), ticks, decimals };
}

export function moneyDecimals(axis: ValueAxis): number {
  if (axis.ticks.every((tick) => Number.isInteger(tick))) {
    return 0;
  }
  return Math.max(2, axis.decimals);
}
