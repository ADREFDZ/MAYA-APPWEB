import { Alert } from "@/components/ui";
import { getCurrentUser } from "@/lib/session";
import { loadBoard } from "@/lib/crm/data";
import { CrmBoard } from "@/components/crm/board/crm-board";

export const metadata = { title: "Deals" };

export default async function DealsPage() {
  const [user, board] = await Promise.all([getCurrentUser(), loadBoard("deal")]);
  const canSeeAll = user.permissions.has("crm.deals.read");

  return (
    <div className="space-y-4">
      {board.error && <Alert tone="danger">{board.error}</Alert>}
      <CrmBoard
        kind="deal"
        title="Deals"
        description="Cada deal se nombra EMPRESA – NOMBRE – PROYECTO y siempre tiene próximo seguimiento. Valores sin IVA, en MXN o USD."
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
