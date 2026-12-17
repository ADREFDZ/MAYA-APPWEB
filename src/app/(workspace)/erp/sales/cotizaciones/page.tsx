import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { QUOTE_SELECT, type QuoteRow } from "../shared";
import { QuotesView } from "./quotes-view";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Cotizaciones") };
}

/** Cotizaciones (Quotes de SPS). Se crean desde el deal; aquí se ven todas las que la persona puede ver. */
export default async function CotizacionesPage({ searchParams }: { searchParams: Promise<{ estado?: string; mias?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, getCurrentUser()]);
  const p = user.permissions;
  if (!["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own"].some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const [quotes, people] = await Promise.all([
    supabase.from("quotes").select(QUOTE_SELECT).order("updated_at", { ascending: false }).limit(2000),
    supabase.rpc("crm_people"),
  ]);
  const canSeeAll = p.has("erp.orders.read") || p.has("crm.deals.read");
  return (
    <QuotesView
      initialRows={(quotes.data ?? []) as unknown as QuoteRow[]}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      userId={user.id}
      topic={canSeeAll ? "erp:quotes:all" : `erp:quotes:owner:${user.id}`}
      params={{ estado: sp.estado, mias: sp.mias }}
      loadError={!!quotes.error}
    />
  );
}
