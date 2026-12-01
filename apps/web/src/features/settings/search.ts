import { focusSettingControl } from "../../design-system/focus-control";
import type { SettingsPage } from "../../navigation/route";
import type { Platform } from "../../platform/contract";
import {
  type Keys,
  type Text,
  chordText,
  chordsOf,
  clocks,
  commands,
  densities,
  familyCommands,
  familyOf,
  fits,
  fontSources,
  languageNames,
  modes,
  notifyModes,
  overlays,
} from "@kraka/interface-core";

export interface Found {
  readonly page: SettingsPage;
  readonly anchor: string;
  readonly fallback: string | null;
  readonly title: string;
  readonly trail: string;
  readonly terms: string;
}

interface Entry {
  readonly anchor: string;
  readonly title: string;
  readonly terms?: readonly string[];
}

function section(
  page: SettingsPage,
  pageName: string,
  anchor: string,
  title: string,
  rows: readonly Entry[],
  terms: readonly string[] = [],
): Found[] {
  return [
    { page, anchor, fallback: null, title, trail: pageName, terms: terms.join("\n") },
    ...rows.map((row) => ({
      page,
      anchor: row.anchor,
      fallback: anchor,
      title: row.title,
      trail: `${pageName} › ${title}`,
      terms: (row.terms ?? []).join("\n"),
    })),
  ];
}

export function settingsIndex(
  text: Text,
  platform: Pick<Platform, "kind" | "os">,
  keys: Keys,
): readonly Found[] {
  const s = text.settings;
  const g = text.general;
  const look = text.look;
  const ty = look.typography;
  const wp = look.wallpaper;
  const tr = look.transparency;
  const desktop = platform.kind === "desktop";
  const shortcut = (id: Parameters<typeof chordsOf>[1]): string[] =>
    chordsOf(keys, id).map((chord) => chordText(chord, keys.os));
  return [
    {
      page: "general",
      anchor: "page.general",
      fallback: null,
      title: s.general,
      trail: s.title,
      terms: g.description,
    },
    ...section(
      "general",
      s.general,
      "general.region",
      g.region.title,
      [
        {
          anchor: "general.language",
          title: g.language.choice,
          terms: [...Object.values(languageNames), g.language.followsSystem[platform.kind]],
        },
        {
          anchor: "general.clock",
          title: g.clock.title,
          terms: clocks.map((clock) => g.clock.choices[clock]),
        },
      ],
      [g.region.description],
    ),
    ...section(
      "general",
      s.general,
      "general.notify",
      g.notify.title,
      [
        {
          anchor: "general.alerts",
          title: g.notify.choice,
          terms: [g.notify.hint, ...notifyModes.map((mode) => g.notify.modes[mode])],
        },
      ],
      [g.notify.description],
    ),
    ...(desktop
      ? section(
          "general",
          s.general,
          "general.power",
          g.power.title,
          [
            {
              anchor: "general.keepAwake",
              title: g.power.keepAwake,
              terms: [g.power.keepAwakeHint],
            },
          ],
          [g.power.description],
        )
      : []),
    {
      page: "appearance",
      anchor: "page.appearance",
      fallback: null,
      title: s.appearance,
      trail: s.title,
      terms: "",
    },
    ...section("appearance", s.appearance, "look.theme", look.theme.title, [
      {
        anchor: "look.mode",
        title: look.mode.title,
        terms: modes.map((mode) => look.mode.modes[mode]),
      },
      ...(desktop ? [{ anchor: "look.accent", title: look.theme.accent }] : []),
    ]),
    ...section(
      "appearance",
      s.appearance,
      "look.typography",
      ty.title,
      [
        {
          anchor: "look.fontSource",
          title: ty.source,
          terms: fontSources.map((source) => ty.sources[source]),
        },
        { anchor: "look.preset", title: ty.preset },
        {
          anchor: "look.density",
          title: ty.density,
          terms: densities.map((density) => ty.densities[density]),
        },
        { anchor: "look.scale", title: ty.scale },
        { anchor: "look.uiFont", title: ty.uiFont },
        { anchor: "look.contentFont", title: ty.contentFont },
        { anchor: "look.codeFont", title: ty.codeFont },
        { anchor: "look.opticalSizing", title: ty.opticalSizing },
        { anchor: "look.ligatures", title: ty.ligatures },
      ],
      [ty.description],
    ),
    ...section(
      "appearance",
      s.appearance,
      "look.wallpaper",
      wp.title,
      [
        { anchor: "look.wallpaperShow", title: wp.show },
        { anchor: "look.fit", title: wp.fit, terms: fits.map((fit) => wp.fits[fit]) },
        { anchor: "look.opacity", title: wp.opacity },
        { anchor: "look.focal", title: wp.focal },
        { anchor: "look.blur", title: wp.blur },
        {
          anchor: "look.overlay",
          title: wp.overlay,
          terms: overlays.map((overlay) => wp.overlays[overlay]),
        },
        { anchor: "look.tint", title: wp.tint },
      ],
      [wp.description],
    ),
    ...section(
      "appearance",
      s.appearance,
      "look.transparency",
      tr.title,
      [
        { anchor: "look.background", title: tr.background },
        { anchor: "look.levels", title: tr.levels },
        ...(desktop ? [{ anchor: "look.material", title: tr.material }] : []),
        ...(desktop && platform.os === "mac"
          ? [{ anchor: "look.inactive", title: tr.inactive }]
          : []),
      ],
      [tr.description],
    ),
    {
      page: "keys",
      anchor: "page.keys",
      fallback: null,
      title: s.keys,
      trail: s.title,
      terms: text.keys.description,
    },
    ...commands
      .filter((command) => {
        const family = familyOf(command.id);
        return (
          keys.bindings.has(command.id) &&
          (family === null || familyCommands(family)[0] === command.id)
        );
      })
      .map((command): Found => {
        const family = familyOf(command.id);
        const members = family === null ? [command.id] : familyCommands(family);
        return {
          page: "keys",
          anchor: family === null ? `key.${command.id}` : `key.${family}`,
          fallback: null,
          title:
            family === null
              ? text.commands[command.id]
              : family === "jumps"
                ? text.keys.jumpAll
                : text.keys.tabAll,
          trail: `${s.keys} › ${text.keys.groups[command.group].title}`,
          terms: [...members, text.keys.hint(command.id) ?? "", ...members.flatMap(shortcut)].join(
            "\n",
          ),
        };
      }),
    {
      page: "about",
      anchor: "page.about",
      fallback: null,
      title: s.about,
      trail: s.title,
      terms: text.about.version,
    },
  ];
}

function rank(found: Found, terms: readonly string[]): number {
  const title = found.title.toLowerCase();
  const [first = ""] = terms;
  return title.startsWith(first) ? 0 : title.includes(first) ? 1 : 2;
}

export function searchSettings(
  index: readonly Found[],
  query: string,
  limit = 24,
): readonly Found[] {
  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term !== "");
  if (terms.length === 0) {
    return [];
  }
  return index
    .filter((found) => {
      const haystack = `${found.title}\n${found.trail}\n${found.terms}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    })
    .map((found, order) => ({ found, order, rank: rank(found, terms) }))
    .sort((left, right) => left.rank - right.rank || left.order - right.order)
    .slice(0, limit)
    .map(({ found }) => found);
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });
}

function anchored(anchor: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-setting="${CSS.escape(anchor)}"]`);
}

export async function revealSetting(found: Found): Promise<void> {
  if (found.anchor.startsWith("page.")) {
    return;
  }
  let element: HTMLElement | null = null;
  for (let attempt = 0; attempt < 30 && element === null; attempt += 1) {
    await nextFrame();
    element = anchored(found.anchor) ?? (found.fallback === null ? null : anchored(found.fallback));
  }
  if (element === null) {
    return;
  }
  const disclosure = element.closest('[data-slot="collapsible-content"]')?.parentElement;
  const toggle = disclosure?.querySelector<HTMLButtonElement>(
    ':scope > [data-slot="collapsible-trigger"][aria-expanded="false"]',
  );
  if (toggle) {
    toggle.click();
    await nextFrame();
  }
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  element.animate(
    [
      { backgroundColor: "color-mix(in oklab, var(--highlight) 16%, transparent)" },
      { backgroundColor: "color-mix(in oklab, var(--highlight) 16%, transparent)", offset: 0.4 },
      { backgroundColor: "transparent" },
    ],
    { duration: still ? 900 : 1800, easing: "ease-out" },
  );
  if (element.dataset["slot"] === "control-row") {
    focusSettingControl(element);
  } else if (element.dataset["slot"] === "collapsible") {
    element
      .querySelector<HTMLElement>('[data-slot="collapsible-trigger"]')
      ?.focus({ preventScroll: true });
  }
}
