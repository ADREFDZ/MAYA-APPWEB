import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { DEFAULT_RULES, type ReceivingRules } from "@/lib/erp/receiving";
import { RulesForm } from "./rules-form";
import { getTr } from "@/lib/i18n/server";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Reglas de recepción") };
}

/** Reglas de la recepción guiada de contenedores (I-3, ADR-072). Valores iniciales hasta que el equipo los confirme. */
export default async function ReglasRecepcionPage() {
  const tr = await getTr(ERP_SALES);
  const user = await getCurrentUser();
  const p = user.permissions;
  const canEdit = p.has("erp.config.manage") || p.has("admin.config.manage");
  if (!canEdit && !p.has("erp.inventory.read")) redirect("/");
  const supabase = await createClient();
  const { data, error } = await supabase.from("inventory_settings").select("sample_per_block, measure_wins, damaged_to, updated_at").maybeSingle();
  return (
    <div className="space-y-6">
      <PageHeader title={tr("Reglas de recepción")} description={tr("Cómo revisa Almacén un contenedor al llegar. Se aplican en «Recibir contenedor» de cada SIPL.")} />
      {error && <Alert tone="danger">{tr("No se pudieron cargar las reglas. Revisa que se haya corrido la migración 20261210130000.")}</Alert>}
      <RulesForm initial={(data as ReceivingRules | null) ?? DEFAULT_RULES} canEdit={canEdit} />
    </div>
  );
}
