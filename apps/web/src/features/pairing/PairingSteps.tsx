import { useState } from "react";
import { Button } from "../../components/ui/button";
import type { PairingClient, PairingView } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { InviteForm } from "./InviteForm";

const order = ["identify", "request", "approve"] as const;

export function PairingSteps({
  view,
  pairing,
  problem,
  describe,
}: {
  readonly view: PairingView;
  readonly pairing: PairingClient;
  readonly problem: string | null;
  readonly describe: (error: unknown) => string;
}) {
  const text = useText();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = (task: () => Promise<void>) => () => {
    setBusy(true);
    setFailure(null);
    task()
      .catch((error: unknown) => setFailure(describe(error)))
      .finally(() => setBusy(false));
  };
  const proceed = run(pairing.proceed);
  const restart = run(pairing.restart);
  const cancel = (
    <Button size="sm" variant="ghost" onClick={pairing.cancel} disabled={busy}>
      {text.pairing.cancel}
    </Button>
  );
  const notice = failure ?? problem;
  return (
    <section
      aria-labelledby="pairing-title"
      data-testid="pairing"
      className="mx-3 mt-3 flex flex-col gap-3 rounded-lg bg-(--control) px-3 py-3 text-ui-body ring-1 ring-foreground/10"
    >
      <h2 id="pairing-title" className="text-ui-title">
        {text.pairing.title}
      </h2>
      <ol className="flex flex-wrap gap-3 text-ui-caption text-muted-foreground">
        {order.map((stage, index) => (
          <li
            key={stage}
            aria-current={stage === view.stage ? "step" : undefined}
            className={stage === view.stage ? "text-foreground" : undefined}
          >
            {index + 1}. {text.pairing.steps[stage]}
          </li>
        ))}
      </ol>
      {view.stage === "approve" ? (
        <div className="flex flex-col gap-2">
          <p className="text-ui-label">
            {view.code === null ? text.pairing.contacting : text.pairing.code(view.code)}
          </p>
          {view.waiting ? (
            <div className="flex items-center gap-2">
              <p role="status" className="min-w-0 flex-1 text-ui-caption text-muted-foreground">
                {text.pairing.waiting}
              </p>
              {cancel}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 text-ui-caption text-muted-foreground">
                {notice === null ? text.pairing.stopped : null}
              </p>
              <Button size="sm" variant="ghost" onClick={restart} disabled={busy}>
                {text.pairing.restart}
              </Button>
              <Button size="sm" onClick={proceed} disabled={busy}>
                {text.pairing.resume}
              </Button>
            </div>
          )}
        </div>
      ) : view.invited ? (
        <div className="flex flex-col gap-2">
          <p>{view.stage === "identify" ? text.pairing.identify : text.pairing.request}</p>
          {view.stage === "identify" ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-ui-caption">
              <dt className="text-muted-foreground">{text.pairing.environment}</dt>
              <dd className="font-mono break-all">{view.environmentId}</dd>
              <dt className="text-muted-foreground">{text.pairing.key}</dt>
              <dd className="font-mono break-all">{view.publicKey}</dd>
            </dl>
          ) : null}
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={proceed} disabled={busy}>
              {view.stage === "identify" ? text.pairing.trust : text.pairing.requestAction}
            </Button>
            {cancel}
          </div>
        </div>
      ) : (
        <InviteForm onOffer={pairing.offer} />
      )}
      {notice === null ? null : (
        <p role="alert" className="text-ui-caption text-destructive">
          {notice}
        </p>
      )}
    </section>
  );
}
