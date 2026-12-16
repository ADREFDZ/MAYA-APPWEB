import { redirect } from "next/navigation";
import { Alert, ButtonLink, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { PO_SELECT, PURCHASING_PERMS, canSeePurchaseCosts, type PoRow, type PurchaseTotals } from "../shared";
import { PosView } from "./pos-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES as TAB_TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TAB_TITLES))("Órdenes de compra") };
}

const TITLES: Record<string, [string, string]> = {
  abiertas: ["OC abiertas", "Open POs"],
  borrador: ["OC en borrador", "Draft POs"],
  por_autorizar: ["OC por autorizar", "POs Pending Approval"],
  cerradas: ["OC cerradas", "Closed POs"],
};

/** Purchase Orders de SPS (ADR-046). Compras las arma, las emite (eso es aprobarlas) y les captura las SIPL. */
export default async function OrdenesPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const tr = await getTr(ERP_PURCHASES);
  const sp = await searchParams;
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const p = user.permissions;
  if (!PURCHASING_PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const showCosts = canSeePurchaseCosts(p);
  const [{ data, error }, totals] = await Promise.all([
    supabase.from("purchase_orders").select(PO_SELECT).order("created_at", { ascending: false }).limit(2000),
    showCosts ? supabase.rpc("erp_purchase_totals") : Promise.resolve({ data: null }),
  ]);
  const estado = sp.estado && TITLES[sp.estado] ? sp.estado : null;
  const en = locale === "en";
  return (
    <div className="space-y-5">
      <PageHeader
        title={estado ? TITLES[estado][en ? 1 : 0] : en ? "Purchase Orders" : "Órdenes de compra"}
        actions={p.has("erp.purchasing.manage") ? <ButtonLink href="/erp/purchases/ordenes/nueva" size="sm">{tr("Nueva OC")}</ButtonLink> : undefined}
      />
      {error && <Alert tone="danger">{tr("No se pudieron cargar las órdenes de compra. Si es la primera vez, falta correr la migración de compras.")}</Alert>}
      <PosView key={estado ?? "todas"} initialRows={(data ?? []) as unknown as PoRow[]} estado={estado} showCosts={showCosts} initialTotals={((totals.data as PurchaseTotals | null)?.po ?? {})} />
    </div>
  );
}
