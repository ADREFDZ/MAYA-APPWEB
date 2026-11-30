import { Alert } from "@/components/ui";
import { getCurrentUser } from "@/lib/session";
import { loadBoard } from "@/lib/crm/data";
import { CrmBoard } from "@/components/crm/board/crm-board";

export const metadata = { title: "Leads" };

export default async function LeadsPage() {
  const [user, board] = await Promise.all([getCurrentUser(), loadBoard("lead")]);
  const canSeeAll = user.permissions.has("crm.deals.read");

  return (
    <div className="space-y-4">
      {board.error && <Alert tone="danger">{board.error}</Alert>}
      <CrmBoard
        kind="lead"
        title="Leads"
        description="Primer contacto y calificación. Cuando el prospecto pide cotización, se convierte en Deal."
        initialRows={board.records}
        options={board.options}
        sellers={board.sellers}
        names={board.names}
        alertsById={board.alertsById}
        layout={board.layout}
        views={board.views}
        currentUserId={user.id}
        canSeeAll={canSeeAll}
        canManage={user.permissions.has("crm.config.manage")}
      />
    </div>
  );
}
