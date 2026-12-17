import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { DEFAULT_PRICE_SETTINGS, type PriceSettings } from "@/lib/erp/pricing";
import { MarginsForm } from "./margins-form";
import type { Metadata } from "next";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Precios y márgenes") };
}

/** Configuración → Precios y márgenes (ADR-116): de aquí salen el precio mínimo, el sugerido de lista y la comisión estimada. */
export default async function PreciosSetupPage() {
  const tr = await getTr(ERP_SALES);
  const user = await getCurrentUser();
  const p = user.permissions;
  const canEdit = p.has("erp.config.manage") || p.has("admin.config.manage");
  if (!canEdit && !p.has("finance.costs.read")) redirect("/erp/setup");
  const supabase = await createClient();
  const { data, error } = await supabase.from("sales_settings").select("min_margin_imported, min_margin_national, list_margin, commission_pct").limit(1).maybeSingle();
  const s = (data ?? {}) as Partial<Record<keyof PriceSettings, number | string>>;
  const initial: PriceSettings = {
    min_margin_imported: Number(s.min_margin_imported ?? DEFAULT_PRICE_SETTINGS.min_margin_imported),
    min_margin_national: Number(s.min_margin_national ?? DEFAULT_PRICE_SETTINGS.min_margin_national),
    list_margin: Number(s.list_margin ?? DEFAULT_PRICE_SETTINGS.list_margin),
    commission_pct: Number(s.commission_pct ?? DEFAULT_PRICE_SETTINGS.commission_pct),
  };
  return (
    <div className="space-y-6">
      <PageHeader title={tr("Precios y márgenes")} description={tr("De aquí salen el precio mínimo y el sugerido de lista de cada material, y la comisión estimada de las cotizaciones.")} />
      {error && <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración 20261222090000.")}</Alert>}
      <MarginsForm initial={initial} canEdit={canEdit && !error} />
    </div>
  );
}
