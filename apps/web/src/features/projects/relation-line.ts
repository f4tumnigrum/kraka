import type { Catalog, ProjectRelation, Text } from "@kraka/interface-core";

export function relationLine(
  text: Text,
  catalog: Catalog,
  relations: readonly ProjectRelation[],
): string | null {
  const nameOf = (relation: ProjectRelation): string =>
    catalog.projects.find((known) => known.id === relation.projectId)?.name ??
    relation.path
      .split(/[\\/]/)
      .filter((part) => part !== "")
      .at(-1) ??
    relation.path;
  const parts = (["inside", "contains"] as const).flatMap((kind) => {
    const names = relations.filter((relation) => relation.kind === kind).map(nameOf);
    return names.length === 0 ? [] : [text.projects.relations[kind](names.join(", "))];
  });
  return parts.length === 0 ? null : parts.join(" · ");
}
