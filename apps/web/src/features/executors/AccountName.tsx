import { maskAccount } from "@kraka/interface-core";
import { useState } from "react";
import { useText } from "../../shared/i18n/text";

export function AccountName({ account }: { readonly account: string }) {
  const text = useText();
  const [shown, setShown] = useState(false);
  const action = shown ? text.executors.hideAccount : text.executors.showAccount;
  return (
    <button
      type="button"
      aria-pressed={shown}
      aria-label={action}
      title={action}
      data-slot="account-name"
      className="-mx-1 min-w-0 truncate rounded-sm px-1 text-start outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
      onClick={() => {
        setShown(!shown);
      }}
    >
      {shown ? account : maskAccount(account)}
    </button>
  );
}
