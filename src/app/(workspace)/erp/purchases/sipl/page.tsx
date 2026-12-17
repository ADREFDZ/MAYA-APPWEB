import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { PURCHASING_PERMS, SIPL_SELECT, canSeePurchaseCosts, type DocsSummary, type PurchaseTotals, type SiplRow } from "../shared";
import { SiplListView } from "./sipl-list-view";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES as TAB_TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TAB_TITLES))("Facturas y packing lists") };
}


/** Supplier Invoices / Packing Lists de SPS (ADR-046). Almacén recibe desde aquí. */
export default async function SiplPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, getCurrentUser()]);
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
  return (
    <SiplListView
      initialRows={(data ?? []) as unknown as SiplRow[]}
      params={{ estado: sp.estado }}
      showCosts={showCosts}
      initialTotals={(totals.data as PurchaseTotals | null)?.sipl ?? {}}
      initialDocs={Object.fromEntries(docs.map((d) => [d.sipl_id, d]))}
      loadError={!!error}
    />
  );
}
