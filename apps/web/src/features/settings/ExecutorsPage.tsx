import { groupOf, quotaAccounts } from "@kraka/interface-core";
import { Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { useReadable } from "../../hooks/use-readable";
import { navigate, pathOf, type Route } from "../../navigation/route";
import type { Platform, WorkAccess } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { AddExecutor } from "../executors/AddExecutor";
import { ExecutorCard } from "../executors/ExecutorCard";
import { ExecutorDetail } from "../executors/ExecutorDetail";
import { ExecutorGrid } from "../executors/ExecutorGrid";
import { type HelpHost, useExecutorHelp } from "../executors/use-executor-help";
import { SettingsBack } from "./SettingsBack";
import { SettingsHeader } from "./SettingsHeader";

export type ExecutorsHost = HelpHost &
  Pick<Platform, "language"> &
  WorkAccess<"catalog" | "quotas">;

export function ExecutorsPage({
  item,
  machine,
  platform,
}: {
  readonly item: string | undefined;
  readonly machine: string | undefined;
  readonly platform: ExecutorsHost;
}) {
  const list: Route = { kind: "settings", page: "executors", machine };
  const text = useText();
  const words = text.executors;
  const catalog = useReadable(platform.work.catalog);
  const quotas = useReadable(platform.work.quotas);
  const { language } = useReadable(platform.language);
  const help = useExecutorHelp(platform);
  const [now] = useState(Date.now);
  const [adding, setAdding] = useState(false);
  const accounts = quotaAccounts(catalog, quotas, now);
  const all = catalog.executors;
  const quotaOf = (id: string) => accounts.find((account) => account.instanceId === id) ?? null;
  if (item !== undefined) {
    const picked = all.find((instance) => instance.id === item);
    return (
      <div data-slot="executors-page" className="@container/roster flex min-w-0 flex-col">
        {picked === undefined ? (
          <>
            <SettingsBack
              label={text.settings.executors}
              onBack={() => {
                navigate(list);
              }}
            />
            <SettingsHeader title={text.settings.executors} />
            <p className="px-1 py-16 text-ui-body text-muted-foreground">{words.gone}</p>
          </>
        ) : (
          <ExecutorDetail
            instance={picked}
            quota={quotaOf(picked.id)}
            help={help}
            language={language}
            now={now}
            onBack={() => {
              navigate(list);
            }}
          />
        )}
      </div>
    );
  }
  const installed = all.filter((instance) => groupOf(instance) !== "absent");
  const absent = all.filter((instance) => groupOf(instance) === "absent");
  const checking = all.some((instance) => instance.readiness.checking);
  const groups = [
    { group: "installed", title: words.groups.installed, listed: installed, open: true },
    { group: "absent", title: words.groups.absent, listed: absent, open: installed.length === 0 },
  ] as const;
  return (
    <div data-slot="executors-page" className="@container/roster flex min-w-0 flex-col gap-4">
      <SettingsHeader
        title={text.settings.executors}
        action={
          <div className="flex shrink-0 items-center gap-1">
            {help.owner ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={words.add}
                title={words.add}
                data-slot="add-executor"
                onClick={() => {
                  setAdding(true);
                }}
              >
                <Plus />
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={words.checkAgain}
              title={words.checkAgain}
              disabled={checking}
              onClick={() => {
                help.client.recheck(all.map((instance) => instance.id)).catch(() => undefined);
              }}
            >
              <RefreshCw />
            </Button>
          </div>
        }
      />
      {adding ? (
        <AddExecutor
          help={help}
          language={language}
          onClose={() => {
            setAdding(false);
          }}
          onAdded={(instanceId) => {
            setAdding(false);
            navigate({ kind: "settings", page: "executors", machine, item: instanceId });
          }}
        />
      ) : null}
      {all.length === 0 ? (
        <p className="px-1 py-16 text-ui-body text-muted-foreground">{words.none}</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-6">
          {groups.map(({ group, title, listed, open }) =>
            listed.length === 0 ? null : (
              <ExecutorGrid
                key={group}
                group={group}
                title={title}
                count={listed.length}
                startsOpen={open}
              >
                {listed.map((instance) => {
                  const route: Route = {
                    kind: "settings",
                    page: "executors",
                    machine,
                    item: instance.id,
                  };
                  return (
                    <ExecutorCard
                      key={instance.id}
                      instance={instance}
                      plan={quotaOf(instance.id)?.plan ?? null}
                      owner={help.owner}
                      href={pathOf(route)}
                      onOpen={() => {
                        navigate(route);
                      }}
                    />
                  );
                })}
              </ExecutorGrid>
            ),
          )}
        </div>
      )}
    </div>
  );
}
