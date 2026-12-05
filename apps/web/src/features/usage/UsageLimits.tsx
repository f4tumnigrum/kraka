import { type Language, type QuotaAccount, languageTags } from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { QuotaSection } from "./QuotaSection";
import { label } from "./usage-chrome";

export function UsageLimits({
  accounts,
  language,
  now,
}: {
  readonly accounts: readonly QuotaAccount[];
  readonly language: Language;
  readonly now: number;
}) {
  const text = useText();
  const silent = accounts.filter((account) => account.standing === "unsupported");
  if (accounts.length === 0) {
    return (
      <p data-slot="usage-limits" className="px-1 pt-2 text-ui-body text-muted-foreground">
        {text.quota.none}
      </p>
    );
  }
  return (
    <div data-slot="usage-limits" className="flex min-w-0 flex-col gap-9 px-1 pt-2">
      <p className={`${label} -mb-4`}>{text.quota.remaining}</p>
      {accounts
        .filter((account) => account.standing !== "unsupported")
        .map((account) => (
          <QuotaSection key={account.instanceId} account={account} language={language} now={now} />
        ))}
      {silent.length === 0 ? null : (
        <p className="text-ui-caption text-muted-foreground">
          {text.quota.unsupported(
            new Intl.ListFormat(languageTags[language], { type: "conjunction" }).format(
              silent.map((account) => account.name),
            ),
          )}
        </p>
      )}
    </div>
  );
}
