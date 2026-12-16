import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { PURCHASING_PERMS, SIPL_SELECT, canSeePurchaseCosts, type DocsSummary, type PurchaseTotals, type SiplRow } from "../shared";
import { SiplListView } from "./sipl-list-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES as TAB_TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TAB_TITLES))("Facturas y packing lists") };
}

const TITLES: Record<string, [string, string]> = {
  transito: ["Sin recibir (en tránsito)", "Inventory Not Received"],
  recibidas: ["Recibidas", "Received"],
};

/** Supplier Invoices / Packing Lists de SPS (ADR-046). Almacén recibe desde aquí. */
export default async function SiplPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const tr = await getTr(ERP_PURCHASES);
  const sp = await searchParams;
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const p = user.permissions;
  if (!PURCHASING_PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const showCosts = canSeePurchaseCosts(p);
  const [{ data, error }, totals] = await Promise.all([
    supabase.from("supplier_invoices").select(SIPL_SELECT).order("created_at", { ascending: false }).limit(2000),
    showCosts ? supabase.rpc("erp_purchase_totals") : Promise.resolve({ data: null }),
  ]);
  // Documentos del embarque por SIPL (obligatorios cumplidos, faltantes antes de llegar, por revisar).
  const ids = ((data ?? []) as unknown as SiplRow[]).map((r) => r.id);
  const docs = ids.length ? ((await supabase.rpc("erp_sipl_docs_summary", { p_ids: ids })).data as DocsSummary[] | null) ?? [] : [];
  const estado = sp.estado && TITLES[sp.estado] ? sp.estado : null;
  const en = locale === "en";
  return (
    <div className="space-y-5">
      <PageHeader title={estado ? TITLES[estado][en ? 1 : 0] : en ? "Supplier Invoices / Packing Lists" : tr("Facturas de proveedor y packing lists")} />
      {error && <Alert tone="danger">{tr("No se pudieron cargar las SIPL. Si es la primera vez, falta correr la migración de compras.")}</Alert>}
      <SiplListView key={estado ?? "todas"} initialRows={(data ?? []) as unknown as SiplRow[]} estado={estado} showCosts={showCosts} initialTotals={((totals.data as PurchaseTotals | null)?.sipl ?? {})} initialDocs={Object.fromEntries(docs.map((d) => [d.sipl_id, d]))} />
    </div>
  );
}
