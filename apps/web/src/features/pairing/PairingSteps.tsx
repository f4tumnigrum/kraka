import { maxDeviceName, shortIdentity } from "@kraka/interface-core";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { TextField } from "../../design-system/controls";
import { cn } from "../../lib/utils";
import type { PairingClient, PairingTrouble, PairingView } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { askPrimary, askQuiet } from "../chat/asks/AskStrip";
import { deviceLabel } from "../devices/device-words";
import { InviteForm } from "./InviteForm";
import { PairingCode } from "./PairingCode";
import { PairingProgress } from "./PairingProgress";

type Remedy = "retry" | "reload" | "startOver" | null;

const remedies: Readonly<Record<PairingTrouble, Remedy>> = {
  offline: "retry",
  reconnecting: null,
  outdated: "reload",
  identityChanged: "startOver",
  expired: "startOver",
  declined: "startOver",
  revoked: null,
  keyExpired: null,
  unknownDevice: null,
  other: "retry",
};

const lost: ReadonlySet<PairingTrouble> = new Set(["revoked", "keyExpired", "unknownDevice"]);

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
  const field = useId();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [name, setName] = useState(() =>
    view.platform === null ? "" : deviceLabel(text, view.platform),
  );
  const run = (task: () => Promise<void>) => () => {
    setBusy(true);
    setFailure(null);
    task()
      .catch((error: unknown) => {
        setFailure(describe(error));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const proceed = run(() => pairing.proceed(view.stage === "request" ? name.trim() || null : null));
  const restart = run(pairing.restart);
  const trouble = view.trouble;
  const remedy = trouble === null ? null : remedies[trouble];
  const troubleLine =
    trouble === null
      ? null
      : trouble === "other"
        ? (problem ?? text.pairing.stopped)
        : text.pairing.troubles[trouble];
  const cancel = (
    <Button variant="ghost" size="xs" className={askQuiet} onClick={pairing.cancel} disabled={busy}>
      {text.pairing.cancel}
    </Button>
  );
  const identity = view.environmentId ?? "";
  const surface = useRef<HTMLElement>(null);
  const focusKey = `${view.stage ?? ""}:${view.invited ? "1" : "0"}:${trouble ?? ""}:${view.waiting ? "1" : "0"}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus moves each time the surface changes step
  useEffect(() => {
    const held = surface.current;
    if (held === null) return;
    const target =
      held.querySelector<HTMLElement>("input:not([disabled])") ??
      held.querySelector<HTMLElement>('button[type="submit"]:not([disabled])') ??
      held.querySelector<HTMLElement>("button:not([disabled])");
    const active = document.activeElement;
    if (target !== null && (active === null || active === document.body || !held.contains(active)))
      target.focus();
  }, [focusKey]);
  return (
    <div
      data-slot="pairing-veil"
      className="fixed inset-0 z-50 grid place-items-center bg-background/55 p-4 backdrop-blur-[3px]"
    >
      <section
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pairing-title"
        data-testid="pairing"
        data-stage={view.stage ?? "none"}
        data-trouble={trouble ?? undefined}
        className="flex w-full max-w-[23rem] min-w-0 flex-col gap-4 rounded-[calc(var(--radius)+4px)] bg-popover px-5 pt-4 pb-4 text-ui-body text-popover-foreground shadow-(--glass-shadow)"
      >
        <header className="flex flex-col gap-1">
          <h2 id="pairing-title" className="text-ui-title text-foreground">
            {text.pairing.heading}
          </h2>
          {view.invited ? <PairingProgress stage={view.stage} /> : null}
        </header>
        {!view.invited ? (
          <>
            {trouble !== null && lost.has(trouble) ? (
              <p role="alert" className="text-ui-label text-foreground">
                {troubleLine}
              </p>
            ) : null}
            <InviteForm onOffer={pairing.offer} />
          </>
        ) : troubleLine !== null ? (
          <div className="flex flex-col gap-3">
            <p
              role={trouble === "reconnecting" ? "status" : "alert"}
              className={cn(
                "text-ui-label",
                trouble === "reconnecting" ? "ink-busy w-fit" : "text-foreground",
              )}
            >
              {troubleLine}
            </p>
            {view.code === null || trouble !== "reconnecting" ? null : (
              <PairingCode code={view.code} />
            )}
            <div className="-ml-1.5 flex items-center gap-1">
              {remedy === "retry" ? (
                <Button size="xs" className={cn(askPrimary, "ml-1.5")} onClick={pairing.retry}>
                  {text.pairing.retry}
                </Button>
              ) : remedy === "reload" ? (
                <Button
                  size="xs"
                  className={cn(askPrimary, "ml-1.5")}
                  onClick={() => {
                    globalThis.location.reload();
                  }}
                >
                  {text.pairing.reload}
                </Button>
              ) : remedy === "startOver" ? (
                <Button
                  size="xs"
                  className={cn(askPrimary, "ml-1.5")}
                  onClick={restart}
                  disabled={busy}
                >
                  {text.pairing.startOver}
                </Button>
              ) : (
                cancel
              )}
            </div>
          </div>
        ) : view.stage === "approve" ? (
          <div className="flex flex-col gap-3">
            <div aria-live="polite" className="flex flex-col gap-3">
              {view.code === null ? (
                <p className="ink-busy w-fit text-ui-label">{text.pairing.contacting}</p>
              ) : (
                <>
                  <PairingCode code={view.code} />
                  <p className="text-ui-caption text-muted-foreground">{text.pairing.checkCode}</p>
                </>
              )}
            </div>
            <div className="-ml-1.5 flex min-w-0 items-center gap-1">
              {view.waiting ? (
                <>
                  <span role="status" className="ink-busy ml-1.5 min-w-0 truncate text-ui-caption">
                    {text.pairing.waitingOwner}
                  </span>
                  <span className="ml-auto">{cancel}</span>
                </>
              ) : (
                <>
                  <Button
                    size="xs"
                    className={cn(askPrimary, "ml-1.5")}
                    onClick={proceed}
                    disabled={busy}
                  >
                    {text.pairing.resume}
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    className={askQuiet}
                    onClick={restart}
                    disabled={busy}
                  >
                    {text.pairing.startOver}
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              proceed();
            }}
          >
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-ui-label text-foreground">
                {text.pairing.environmentShort(full ? "" : shortIdentity(identity))}
              </p>
              {full ? (
                <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-ui-micro">
                  <dt className="text-muted-foreground">{text.pairing.environment}</dt>
                  <dd className="m-0 font-mono break-all">{view.environmentId}</dd>
                  <dt className="text-muted-foreground">{text.pairing.key}</dt>
                  <dd className="m-0 font-mono break-all">{view.publicKey}</dd>
                </dl>
              ) : null}
              <button
                type="button"
                aria-expanded={full}
                className="w-fit rounded-sm text-ui-micro text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
                onClick={() => {
                  setFull(!full);
                }}
              >
                {full ? text.pairing.hideFull : text.pairing.showFull}
              </button>
            </div>
            {view.stage === "request" ? (
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={field} className="text-ui-caption text-muted-foreground">
                  {text.pairing.name}
                </label>
                <TextField
                  id={field}
                  value={name}
                  maxLength={maxDeviceName}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => {
                    setName(event.target.value);
                  }}
                />
              </div>
            ) : null}
            <div className="-ml-1.5 flex items-center gap-1">
              <Button type="submit" size="xs" className={cn(askPrimary, "ml-1.5")} disabled={busy}>
                {view.stage === "identify" ? text.pairing.trust : text.pairing.requestAction}
              </Button>
              {cancel}
            </div>
          </form>
        )}
        {failure === null ? null : (
          <p role="alert" className="text-ui-caption text-destructive">
            {failure}
          </p>
        )}
      </section>
    </div>
  );
}
