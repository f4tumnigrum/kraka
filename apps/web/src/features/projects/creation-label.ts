import { type Creation, type Text, creationView } from "@kraka/interface-core";

export function creationLabel(text: Text, creation: Creation): string {
  const view = creationView(creation);
  const t = text.projects.creation;
  if (view.tone === "failed") return t.failedShort;
  if (view.tone === "cancelled") return t.cancelledShort;
  if (view.percent !== null && view.tone === "running") return t.percent(view.percent);
  return view.stage === null ? "" : t.stages[view.stage];
}

export function creationName(text: Text, creation: Creation): string {
  return creation.name === "" ? text.projects.source.create : creation.name;
}
