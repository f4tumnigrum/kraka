import { type LanguageState, Refusal } from "@kraka/interface-core";
import { useReadable } from "../../hooks/use-readable";
import type { PairingClient, Readable } from "../../platform/contract";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { ConnectionProblem } from "./ConnectionProblem";
import { PairingSteps } from "./PairingSteps";

export function PairingPanel({
  pairing,
  language,
}: {
  readonly pairing: PairingClient;
  readonly language: Readable<LanguageState>;
}) {
  const text = useText();
  const view = useReadable(pairing.state);
  const { language: spoken } = useReadable(language);
  const describe = (error: unknown) => explain(text, spoken, error);
  const problem = view.problem === null ? null : describe(new Refusal(view.problem));
  if (view.stage === null) {
    return problem === null ? null : (
      <ConnectionProblem message={problem} onRetry={pairing.retry} />
    );
  }
  return <PairingSteps view={view} pairing={pairing} problem={problem} describe={describe} />;
}
