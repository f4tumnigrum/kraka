import { groupedCode } from "@kraka/interface-core";

export function PairingCode({ code }: { readonly code: string }) {
  return (
    <p
      data-slot="pairing-code"
      className="text-[length:calc(var(--type-heading-size)*1.5)] leading-none font-semibold tracking-[0.14em] text-foreground tabular-nums"
    >
      {groupedCode(code)}
    </p>
  );
}
