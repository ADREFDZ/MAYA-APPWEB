import { Alert } from "@/components/ui";
import { getCurrentUser } from "@/lib/session";
import { loadBoard } from "@/lib/crm/data";
import { CrmBoard } from "@/components/crm/board/crm-board";
import { getTr } from "@/lib/i18n/server";
import { CRM_PAGES } from "@/lib/i18n/phrases/crm-pages";

export async function generateMetadata() {
  return { title: (await getTr(CRM_PAGES))("Deals") };
}

export default async function DealsPage() {
  const tr = await getTr(CRM_PAGES);
  const [user, board] = await Promise.all([getCurrentUser(), loadBoard("deal")]);
  const canSeeAll = user.permissions.has("crm.deals.read");

  return (
    <div className="space-y-4">
      {board.error && <Alert tone="danger">{board.error}</Alert>}
      <CrmBoard
        kind="deal"
        title="Deals"
        description={tr("Cada deal se nombra EMPRESA – NOMBRE – PROYECTO y siempre tiene próximo seguimiento. Valores sin IVA, en MXN o USD.")}
        initialRows={board.records}
        options={board.options}
        sellers={board.sellers}
        names={board.names}
        alertsById={board.alertsById}
        layout={board.layout}
        views={board.views}
        currentUserId={user.id}
        canSeeAll={canSeeAll}
        canQuote={user.permissions.has("erp.orders.manage")}
        canManage={user.permissions.has("crm.config.manage")}
      />
    </div>
  );
}
