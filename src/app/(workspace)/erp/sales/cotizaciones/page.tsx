import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { QUOTE_SELECT, type QuoteRow } from "../shared";
import { QuotesView } from "./quotes-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Cotizaciones") };
}

/** Cotizaciones (Quotes de SPS). Se crean desde el deal; aquí se ven todas las que la persona puede ver. */
export default async function CotizacionesPage({ searchParams }: { searchParams: Promise<{ estado?: string; mias?: string }> }) {
  const tr = await getTr(ERP_SALES);
  const sp = await searchParams;
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const p = user.permissions;
  if (!["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own"].some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const [quotes, people] = await Promise.all([
    supabase.from("quotes").select(QUOTE_SELECT).order("updated_at", { ascending: false }).limit(2000),
    supabase.rpc("crm_people"),
  ]);
  const canSeeAll = p.has("erp.orders.read") || p.has("crm.deals.read");
  return (
    <div className="space-y-6">
      <PageHeader title={locale === "en" ? "Quotes" : "Cotizaciones"} description={tr("Se crean desde el deal (CRM → Deals → Cliente y cotizaciones).")} />
      {quotes.error && <Alert tone="danger">{tr("No se pudieron cargar las cotizaciones.")}</Alert>}
      <QuotesView
        key={`${sp.estado ?? ""}-${sp.mias ?? ""}`}
        initialRows={(quotes.data ?? []) as unknown as QuoteRow[]}
        people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
        userId={user.id}
        topic={canSeeAll ? "erp:quotes:all" : `erp:quotes:owner:${user.id}`}
        initialStatus={sp.estado === "por_aprobar" ? "por_aprobar" : null}
        onlyMine={sp.mias === "1"}
      />
    </div>
  );
}
