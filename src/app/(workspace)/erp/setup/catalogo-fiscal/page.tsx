import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import { TITLES } from "@/lib/i18n/phrases/titles";
import type { MaterialTax } from "@/lib/erp/tax";
import { MaterialTaxForm } from "./material-tax-form";
import { UnitsSatForm } from "./units-sat-form";
import type { Metadata } from "next";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Datos fiscales del catálogo") };
}

/** Configuración → Datos fiscales del catálogo (ADR-117): clave SAT y fracción por material, y clave de unidad. */
export default async function CatalogoFiscalPage() {
  const tr = await getTr(ERP_LISTS);
  const user = await getCurrentUser();
  const p = user.permissions;
  const canEdit = p.has("erp.config.manage") || p.has("admin.config.manage") || p.has("erp.catalog.manage");
  if (!canEdit && !p.has("erp.catalog.read")) redirect("/erp/setup");
  const supabase = await createClient();
  const [defaults, fractions, preview, units, products] = await Promise.all([
    supabase.from("material_tax_defaults").select("material, sat_product_key, sat_description, tariff_code, confirmed").order("position"),
    supabase.from("tariff_fractions").select("code, description, igi_rate").eq("is_active", true).order("position").order("code"),
    supabase.rpc("erp_material_tax_preview"),
    supabase.from("units_of_measure").select("code, name, sat_unit_key").eq("is_active", true).order("code"),
    supabase.from("products").select("unit_code").eq("is_active", true).limit(10000),
  ]);
  const byUnit = new Map<string, number>();
  for (const r of (products.data ?? []) as { unit_code: string }[]) byUnit.set(r.unit_code, (byUnit.get(r.unit_code) ?? 0) + 1);
  const error = defaults.error || preview.error || units.error;
  return (
    <div className="space-y-6">
      <PageHeader title={tr("Datos fiscales del catálogo")} description={tr("Clave SAT de cada material, su fracción arancelaria y la clave de cada unidad: lo que pide la factura y el pedimento.")} />
      {error ? (
        <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración 20261223090000.")}</Alert>
      ) : (
        <>
          <MaterialTaxForm
            key={((defaults.data ?? []) as MaterialTax[]).map((d) => `${d.material}:${d.sat_product_key}:${d.tariff_code}:${d.confirmed}`).join("|")}
            initial={(defaults.data ?? []) as MaterialTax[]}
            fractions={(fractions.data ?? []) as { code: string; description: string; igi_rate: number }[]}
            preview={((preview.data ?? []) as { material: string; products: number; missing_sat: number; missing_fraction: number; fillable: number }[]).map((x) => ({ ...x, products: Number(x.products), missing_sat: Number(x.missing_sat), missing_fraction: Number(x.missing_fraction), fillable: Number(x.fillable) }))}
            canEdit={canEdit}
            canFill={p.has("erp.catalog.manage")}
          />
          <UnitsSatForm
            initial={((units.data ?? []) as { code: string; name: string; sat_unit_key: string | null }[]).map((u) => ({ ...u, products: byUnit.get(u.code) ?? 0 })).sort((a, b) => b.products - a.products)}
            canEdit={canEdit}
          />
        </>
      )}
    </div>
  );
}
