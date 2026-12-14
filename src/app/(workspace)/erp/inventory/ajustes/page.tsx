import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { ADJUSTMENT_SELECT, type AdjustmentRow } from "../shared";
import { AdjustmentsView } from "./adjustments-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Ajustes de inventario") };
}

/** Ajustes de inventario (Inventory Adjustments de SPS): Almacén propone, Dirección u Operaciones aprueba (ADR-035). */
export default async function AjustesPage() {
  const tr = await getTr(ERP_INVENTORY);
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
        description={en ? "Warehouse proposes, management approves. Nothing is deducted until approved." : tr("Almacén propone y Gerencia aprueba. Nada se descuenta hasta que se aprueba.")}
      />
      {adjs.error && <Alert tone="danger">{tr("No se pudieron cargar los ajustes. Intenta de nuevo.")}</Alert>}
      <AdjustmentsView
        initialRows={(adjs.data ?? []) as unknown as AdjustmentRow[]}
        people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
        userId={user.id}
        canApprove={p.has("erp.inventory.approve")}
        perms={{ userId: user.id, hold: p.has("erp.holds.manage"), releaseAny: p.has("erp.holds.release_any"), adjust: p.has("erp.inventory.adjust"), approve: p.has("erp.inventory.approve") }}
      />
    </div>
  );
}
