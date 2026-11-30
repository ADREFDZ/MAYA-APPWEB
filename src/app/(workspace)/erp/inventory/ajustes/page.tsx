import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { ADJUSTMENT_SELECT, type AdjustmentRow } from "../shared";
import { AdjustmentsView } from "./adjustments-view";

export const metadata = { title: "Ajustes de inventario" };

/** Ajustes de inventario (Inventory Adjustments de SPS): Almacén propone, Dirección u Operaciones aprueba (ADR-035). */
export default async function AjustesPage() {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const p = user.permissions;
  if (!["erp.inventory.read", "erp.inventory.manage", "erp.inventory.adjust", "erp.inventory.approve"].some((x) => p.has(x))) redirect("/");
  const en = locale === "en";

  const supabase = await createClient();
  const [adjs, people] = await Promise.all([
    supabase.from("inventory_adjustments").select(ADJUSTMENT_SELECT).order("requested_at", { ascending: false }).limit(1000),
    supabase.rpc("crm_people"),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={en ? "Inventory Adjustments" : "Ajustes de inventario"}
        description={en ? "To propose an adjustment, open the slab in Inventory → Location, adjustments and history." : "Para proponer un ajuste abre la placa en Inventario → «Ubicación, ajustes e historial»."}
      />
      {adjs.error && <Alert tone="danger">No se pudieron cargar los ajustes. Intenta de nuevo.</Alert>}
      <AdjustmentsView
        initialRows={(adjs.data ?? []) as unknown as AdjustmentRow[]}
        people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
        userId={user.id}
        canApprove={p.has("erp.inventory.approve")}
      />
    </div>
  );
}
