import type { AccountQuota } from "@kraka/interface-core";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

export function sampleQuotas(
  instance: {
    readonly claude: string;
    readonly codex: string;
    readonly opencode: string;
    readonly pi: string;
    readonly acp: string;
  },
  now: number,
): readonly AccountQuota[] {
  const week = now + 3 * day + 5 * hour;
  const none = { windows: [], plan: null, credits: null, observedAt: null };
  return [
    {
      instanceId: instance.claude,
      standing: "current",
      plan: "Max",
      credits: null,
      observedAt: now - 3 * minute,
      windows: [
        {
          id: "five_hour",
          label: null,
          minutes: 300,
          remaining: 62,
          resetAt: now + 2 * hour + 13 * minute,
          stale: false,
        },
        {
          id: "seven_day",
          label: null,
          minutes: 10080,
          remaining: 38,
          resetAt: week,
          stale: false,
        },
        { id: "fable", label: "Fable", minutes: 10080, remaining: 24, resetAt: week, stale: false },
      ],
    },
    {
      instanceId: instance.codex,
      standing: "current",
      plan: "Pro",
      credits: { unlimited: false, balance: "12.40" },
      observedAt: now - 4 * minute,
      windows: [
        {
          id: "primary",
          label: null,
          minutes: 300,
          remaining: 9,
          resetAt: now + 41 * minute,
          stale: false,
        },
        {
          id: "secondary",
          label: null,
          minutes: 10080,
          remaining: 71,
          resetAt: now + 5 * day + 2 * hour,
          stale: false,
        },
      ],
    },
    { ...none, instanceId: instance.opencode, standing: "failed" },
    { ...none, instanceId: instance.pi, standing: "unsupported" },
    { ...none, instanceId: instance.acp, standing: "unsupported" },
  ];
}
