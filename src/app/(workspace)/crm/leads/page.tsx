import { Alert } from "@/components/ui";
import { getCurrentUser } from "@/lib/session";
import { loadBoard } from "@/lib/crm/data";
import { CrmBoard } from "@/components/crm/board/crm-board";
import { getTr } from "@/lib/i18n/server";
import { CRM_PAGES } from "@/lib/i18n/phrases/crm-pages";

export async function generateMetadata() {
  return { title: (await getTr(CRM_PAGES))("Leads") };
}

export default async function LeadsPage() {
  const tr = await getTr(CRM_PAGES);
  const [user, board] = await Promise.all([getCurrentUser(), loadBoard("lead")]);
  const canSeeAll = user.permissions.has("crm.deals.read");

  return (
    <div className="space-y-4">
      {board.error && <Alert tone="danger">{board.error}</Alert>}
      <CrmBoard
        kind="lead"
        title="Leads"
        description={tr("Primer contacto y calificación. Cuando el prospecto pide cotización, se convierte en Deal.")}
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
