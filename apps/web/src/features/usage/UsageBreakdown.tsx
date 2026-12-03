import type { Language, UsageMetric, UsageReport } from "@kraka/interface-core";
import { useState } from "react";
import { Segmented } from "../../design-system/controls";
import { useText } from "../../shared/i18n/text";
import { UsageMoments } from "./UsageMoments";
import { UsageTable } from "./UsageTable";
import { label } from "./usage-chrome";

export function UsageBreakdown({
  report,
  metric,
  language,
}: {
  readonly report: UsageReport;
  readonly metric: UsageMetric;
  readonly language: Language;
}) {
  const text = useText();
  const [by, setBy] = useState<"model" | "time">("model");
  return (
    <section data-slot="usage-breakdown" className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h2 className={label}>{text.usage.breakdown}</h2>
        <Segmented
          label={text.usage.by}
          value={by}
          options={[
            { value: "model", label: text.usage.bys.model },
            { value: "time", label: text.usage.bys[report.grain] },
          ]}
          onValueChange={setBy}
        />
      </div>
      {by === "model" ? (
        <UsageTable report={report} metric={metric} language={language} />
      ) : (
        <UsageMoments report={report} metric={metric} language={language} />
      )}
    </section>
  );
}
