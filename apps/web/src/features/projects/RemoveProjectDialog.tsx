import type { WorkProject } from "@kraka/interface-core";
import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../design-system/dialogs";
import type { ProjectsClient } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";

export function RemoveProjectDialog({
  project,
  projects,
  onClose,
  onFailure,
  onRemoved,
}: {
  readonly project: WorkProject | null;
  readonly projects: Pick<ProjectsClient, "conversations" | "remove">;
  readonly onClose: () => void;
  readonly onFailure: (error: unknown) => void;
  readonly onRemoved: (projectId: string) => void;
}) {
  const text = useText();
  const t = text.projects.manage;
  const [count, setCount] = useState<{ readonly id: string; readonly n: number } | null>(null);
  const id = project?.id ?? null;
  useEffect(() => {
    if (id === null) return;
    let live = true;
    projects.conversations(id).then(
      (n) => {
        if (live) setCount({ id, n });
      },
      (error: unknown) => {
        if (!live) return;
        onFailure(error);
        onClose();
      },
    );
    return () => {
      live = false;
    };
  }, [id, projects, onClose, onFailure]);
  const known = count !== null && count.id === id ? count.n : null;
  return (
    <ConfirmDialog
      open={project !== null}
      icon={Trash2}
      title={project === null ? "" : t.removeTitle(project.name)}
      description={known === null ? t.counting : t.removeBody(known)}
      cancel={t.cancel}
      confirm={t.removeConfirm}
      busy={known === null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onConfirm={() => {
        if (project === null || known === null) return;
        projects.remove(project.id, known).then(() => {
          onRemoved(project.id);
        }, onFailure);
        onClose();
      }}
    />
  );
}
