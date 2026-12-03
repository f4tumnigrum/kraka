import type { Language, QuotaAccount } from "@kraka/interface-core";
import { familyMarks } from "../../components/marks/marks";
import { useText } from "../../shared/i18n/text";
import { QuotaMeter } from "./QuotaMeter";
import { resetLabel } from "./reset-label";
import { note } from "./usage-chrome";

export function QuotaSection({
  account,
  language,
  now,
}: {
  readonly account: QuotaAccount;
  readonly language: Language;
  readonly now: number;
}) {
  const text = useText();
  const Mark = familyMarks[account.family];
  const credits = account.credits;
  const facts = [
    account.plan,
    credits === null || (!credits.unlimited && credits.balance === null)
      ? null
      : `${text.quota.balance} ${credits.unlimited ? text.quota.unlimited : (credits.balance ?? "")}`,
    account.observedAt === null
      ? null
      : text.quota.updated(resetLabel(language, account.observedAt, now)),
  ].filter((fact) => fact !== null);
  return (
    <section data-slot="quota-section" className="flex min-w-0 flex-col gap-2">
      <h2 className="flex min-w-0 items-baseline gap-2">
        <span className="flex min-w-0 items-center gap-2 text-ui-body font-medium text-foreground">
          <Mark className="size-4 shrink-0" />
          <span className="min-w-0 truncate">{account.name}</span>
        </span>
        <span className={`${note} ml-auto shrink-0 font-normal`}>{facts.join(" · ")}</span>
      </h2>
      {account.lines.length === 0 ? (
        <p className="text-ui-caption text-muted-foreground">
          {account.standing === "failed" ? text.quota.failed : text.quota.unread}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {account.lines.map((line) => (
            <QuotaMeter key={line.id} line={line} language={language} now={now} roomy />
          ))}
        </div>
      )}
    </section>
  );
}
