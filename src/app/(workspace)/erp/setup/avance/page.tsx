import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { TEMPLATES } from "@/lib/erp/import/templates";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { ProgressView, type ModuleRow, type QualityRow, type TemplateSummary } from "./progress-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Avance del ERP") };
}

export default async function ErpProgressPage() {
  const tr = await getTr(ERP_SALES);
  const user = await getCurrentUser();
  const canEdit = user.permissions.has("erp.config.manage") || user.permissions.has("admin.config.manage");
  if (!canEdit && !user.permissions.has("admin.users.read")) redirect("/");

  const supabase = await createClient();
  const [{ data: modules }, { data: items }, { data: checks }] = await Promise.all([
    supabase.from("erp_modules").select("code, phase, name, description, status, position").order("phase").order("position"),
    supabase.from("erp_module_items").select("id, module_code, label, done, position").order("position"),
    supabase.from("erp_quality_checks").select("code, label, description, area, target, is_enabled, last_value, last_total, last_run_at").order("position"),
  ]);

  const rows: ModuleRow[] = (modules ?? []).map((m) => ({
    ...(m as Omit<ModuleRow, "items">),
    items: (items ?? []).filter((i) => i.module_code === m.code).map((i) => ({ id: i.id as string, label: i.label as string, done: Boolean(i.done) })),
  }));
  const templates: TemplateSummary[] = TEMPLATES.map((t) => ({
    code: t.code,
    name: t.name,
    spsReport: t.spsReport,
    target: t.target,
    phase: t.phase,
    headersFrom: t.headersFrom,
    spsPath: t.spsPath ?? null,
    purpose: t.purpose ?? null,
    key: t.key.map((k) => t.fields.find((f) => f.target === k)?.source ?? k),
    fields: t.fields.map((f) => ({ source: f.source, label: f.label, type: f.type, required: Boolean(f.required), note: f.note ?? null })),
    checks: [
      ...t.checks.map((c) => ({ label: c.label, severity: c.severity })),
      ...(t.crossChecks ? [{ label: t.code === "clientes" ? "Posible cliente duplicado" : "Posible proveedor duplicado", severity: "aviso" as const }] : []),
    ],
  }));

  return (
    <div className="space-y-6">
      <LiveRefresh topics={["erp:progress"]} />
      <PageHeader
        title={tr("Avance del ERP")}
        description={tr("Qué se ha construido, qué sigue y qué tan listos están los datos de SPS para el corte. Se actualiza en tiempo real.")}
      />
      <ProgressView modules={rows} checks={(checks ?? []) as QualityRow[]} templates={templates} canEdit={canEdit} />
    </div>
  );
}
