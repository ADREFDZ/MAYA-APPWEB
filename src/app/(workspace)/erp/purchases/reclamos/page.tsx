import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { CLAIM_SELECT, type ClaimRow } from "@/lib/erp/claims";
import { canSeePurchaseCosts } from "../shared";
import { ClaimsView } from "./claims-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Reclamos") };
}

/** Compras → Reclamos al proveedor (Supplier Credit Memos de SPS, ADR-124). */
export default async function ReclamosPage({ searchParams }: { searchParams: Promise<{ filtro?: string }> }) {
  const user = await getCurrentUser();
  if (!canSeePurchaseCosts(user.permissions)) redirect("/erp");
  const { filtro } = await searchParams;
  const supabase = await createClient();
  const { data, error } = await supabase.from("supplier_claims").select(`${CLAIM_SELECT}, supplier_claim_lines(count)`).order("created_at", { ascending: false }).limit(2000);
  return <ClaimsView initialRows={(data ?? []) as unknown as (ClaimRow & { supplier_claim_lines: { count: number }[] })[]} params={{ filtro }} loadError={!!error} />;
}
