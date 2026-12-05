import type { QuotaLine, Text } from "@kraka/interface-core";

function span(text: Text, line: QuotaLine): string {
  if (line.span !== "other") {
    return text.quota.spans[line.span];
  }
  if (line.minutes === null || line.minutes <= 0) {
    return text.quota.spans.other;
  }
  return line.minutes % 1440 === 0
    ? text.quota.days(line.minutes / 1440)
    : text.quota.hours(Math.round(line.minutes / 60));
}

export function lineName(text: Text, line: QuotaLine): string {
  if (line.scope === null) {
    return span(text, line);
  }
  return line.span === "other" && line.minutes === null
    ? line.scope
    : text.quota.scoped(line.scope, span(text, line));
}
