import { getCurrentUser } from "@/lib/session";
import { listDocTasks } from "@/app/(workspace)/pendientes/actions";
import type { TaskDocType } from "@/lib/tasks";
import { DocTasksCard } from "./doc-tasks-card";

/**
 * Tarjeta «Pendientes» de un documento, lista para ponerla en la pantalla (ADR-119). Carga en el servidor los
 * pendientes del documento; `focus` es el `?pendiente=<id>` con el que llega la persona desde su bandeja o un aviso.
 */
export async function DocTasks({ docType, docId, docLabel, focus, canCreate = true, className }: { docType: TaskDocType; docId: string; docLabel: string; focus?: string | null; canCreate?: boolean; className?: string }) {
  const [user, initial] = await Promise.all([getCurrentUser(), listDocTasks(docType, docId)]);
  return (
    <DocTasksCard
      docType={docType}
      docId={docId}
      docLabel={docLabel}
      userId={user.id}
      seesAll={user.permissions.has("tasks.read_all")}
      initial={initial}
      focusId={focus && /^[0-9a-f-]{36}$/.test(focus) ? focus : null}
      canCreate={canCreate}
      className={className}
    />
  );
}
