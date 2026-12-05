import type { Language, QuotaAccount } from "@kraka/interface-core";
import { familyMarks } from "../../components/marks/marks";
import { useText } from "../../shared/i18n/text";
import { QuotaMeter } from "./QuotaMeter";
import { label, note } from "./usage-chrome";

export function QuotaCard({
  groups,
  language,
  now,
}: {
  readonly groups: readonly QuotaAccount[];
  readonly language: Language;
  readonly now: number;
}) {
  const text = useText();
  if (groups.length === 0) {
    return <p className="px-3 py-2.5 text-ui-caption text-muted-foreground">{text.quota.none}</p>;
  }
  return (
    <div data-slot="quota-card" className="flex flex-col gap-4 px-3.5 pt-3 pb-3.5">
      <p className={label}>{text.quota.remaining}</p>
      {groups.map((group) => {
        const Mark = familyMarks[group.family];
        const aside = group.lines.length === 0 ? text.quota.failed : group.plan;
        return (
          <section key={group.instanceId} className="flex min-w-0 flex-col gap-2">
            <h3 className="flex min-w-0 items-center gap-1.5 text-ui-caption font-medium text-foreground">
              <Mark className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{group.name}</span>
              {aside === null ? null : (
                <span className={`${note} shrink-0 font-normal`}>{aside}</span>
              )}
            </h3>
            {group.lines.map((line) => (
              <QuotaMeter key={line.id} line={line} language={language} now={now} />
            ))}
          </section>
        );
      })}
    </div>
  );
}
