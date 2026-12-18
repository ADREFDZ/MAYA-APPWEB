import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { CLAIM_FILE_SELECT, CLAIM_LINE_SELECT, CLAIM_SELECT, type ClaimEvent, type ClaimFile, type ClaimLine, type ClaimRow } from "@/lib/erp/claims";
import { canSeePurchaseCosts } from "../../shared";
import { ClaimView } from "./claim-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Reclamo al proveedor") };
}

/** Reclamo al proveedor (Supplier Return / Credit Memo de SPS, ADR-124). */
export default async function ReclamoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  if (!canSeePurchaseCosts(user.permissions)) redirect("/erp");
  const supabase = await createClient();
  const [claim, lines, files, events, people] = await Promise.all([
    supabase.from("supplier_claims").select(CLAIM_SELECT).eq("id", id).maybeSingle(),
    supabase.from("supplier_claim_lines").select(CLAIM_LINE_SELECT).eq("claim_id", id),
    supabase.from("supplier_claim_files").select(CLAIM_FILE_SELECT).eq("claim_id", id).is("removed_at", null).order("created_at"),
    supabase.from("supplier_claim_events").select("id, event, detail, created_at, created_by").eq("claim_id", id).order("created_at", { ascending: false }),
    supabase.rpc("crm_people"),
  ]);
  if (!claim.data) notFound();
  const rows = ((lines.data ?? []) as unknown as ClaimLine[]).sort((a, b) => (a.stock_units?.serial ?? "").localeCompare(b.stock_units?.serial ?? "", "es", { numeric: true }));
  return (
    <ClaimView
      claim={claim.data as unknown as ClaimRow}
      lines={rows}
      files={(files.data ?? []) as ClaimFile[]}
      events={(events.data ?? []) as ClaimEvent[]}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      canManage={user.permissions.has("erp.purchasing.manage")}
    />
  );
}
