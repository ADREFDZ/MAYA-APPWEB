import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { CATALOGS } from "@/lib/erp/catalogs";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { CatalogsView } from "./catalogs-view";
import { getTr } from "@/lib/i18n/server";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Catálogos generales") };
}

export default async function ErpCatalogsPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const tr = await getTr(ADMIN);
  const [user, { t }] = await Promise.all([getCurrentUser(), searchParams]);
  const canSee = ["erp.config.manage", "admin.config.manage", "finance.fx.manage"].some((p) => user.permissions.has(p));
  if (!canSee) redirect("/");

  const supabase = await createClient();
  const results = await Promise.all(
    CATALOGS.map((c) =>
      supabase
        .from(c.table)
        .select("*")
        .order(c.orderBy, { ascending: c.table !== "exchange_rates" })
        .limit(c.table === "exchange_rates" ? 60 : 500),
    ),
  );
  const [branches, warehouses, currencies, accAccounts] = await Promise.all([
    supabase.from("branches").select("id, name").order("name"),
    supabase.from("warehouses").select("id, code, name").order("code"),
    supabase.from("currencies").select("code, name").neq("code", "MXN").order("code"),
    // Cuentas contables para los motivos de ajuste (solo las que aceptan movimientos; sin permiso de contabilidad llega vacío).
    supabase.from("acc_accounts").select("code, name").eq("accepts_entries", true).eq("is_active", true).order("code"),
  ]);

  const data = Object.fromEntries(CATALOGS.map((c, i) => [c.table, (results[i].data ?? []) as Record<string, unknown>[]]));
  const options = {
    branch_id: (branches.data ?? []).map((b) => ({ value: b.id as string, label: b.name as string })),
    warehouse_id: (warehouses.data ?? []).map((w) => ({ value: w.id as string, label: `${w.code} · ${w.name}` })),
    currency_code: (currencies.data ?? []).map((c) => ({ value: c.code as string, label: `${c.code} · ${c.name}` })),
    account_code: (accAccounts.data ?? []).map((a) => ({ value: a.code as string, label: `${a.code} · ${a.name}` })),
  };
  const editable = Object.fromEntries(CATALOGS.map((c) => [c.table, c.editors.some((p) => user.permissions.has(p))]));

  return (
    <div className="space-y-6">
      {/* Tiempo real: si alguien cambia un catálogo, aquí se ve sin recargar. */}
      <LiveRefresh topics={["erp:config"]} />
      <PageHeader
        title={tr("Catálogos generales")}
        description={tr("Monedas y tipo de cambio, unidades, condiciones de pago, impuestos, folios y motivos de ajuste. Desactivar no borra: lo que ya lo usa lo conserva.")}
      />
      <CatalogsView data={data} options={options} editable={editable} initial={t} />
    </div>
  );
}
