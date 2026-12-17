import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { CRM_PAGES } from "@/lib/i18n/phrases/crm-pages";
import { DUP_KINDS, DUP_SELECT, type DupGroup, type DupKind, type DupRecord } from "./shared";
import { DuplicatesView } from "./duplicates-view";

export async function generateMetadata() {
  return { title: (await getTr(CRM_PAGES))("Posibles duplicados") };
}

/** Posibles duplicados: comparar y unir (solo gerencia, dirección y admin). */
export default async function DuplicadosPage({ searchParams }: { searchParams: Promise<{ tipo?: string }> }) {
  const [{ tipo }, user] = await Promise.all([searchParams, getCurrentUser()]);
  const canAccounts = user.permissions.has("crm.accounts.update_all");
  const canLeads = user.permissions.has("crm.deals.update_all");
  if (!canAccounts && !canLeads) redirect("/crm/cuentas");
  const allowed = DUP_KINDS.filter((k) => (k.key === "lead" ? canLeads : canAccounts));
  const kind: DupKind = allowed.some((k) => k.key === tipo) ? (tipo as DupKind) : allowed[0].key;

  const supabase = await createClient();
  // Grupos de cada tipo (para el conteo de las pestañas); se muestran los del tipo elegido.
  const all = await Promise.all(allowed.map((k) => supabase.rpc("crm_duplicate_groups", { p_kind: k.key })));
  const counts = Object.fromEntries(allowed.map((k, i) => [k.key, ((all[i].data ?? []) as DupGroup[]).length])) as Record<DupKind, number>;
  const groups = ((all[allowed.findIndex((k) => k.key === kind)].data ?? []) as DupGroup[]);
  const ids = [...new Set(groups.flatMap((g) => g.ids))];

  const { table, select } = DUP_SELECT[kind];
  const { data: recs } = ids.length ? await supabase.from(table).select(select).in("id", ids) : { data: [] };
  const records = (recs ?? []) as unknown as DupRecord[];

  // Nombres para mostrar: responsables y cuentas de los contactos.
  const ownerIds = [...new Set(records.map((r) => r.owner_id).filter((x): x is string => !!x))];
  const accountIds = kind === "contacto" ? [...new Set(records.map((r) => r.account_id).filter((x): x is string => !!x))] : [];
  const [{ data: owners }, { data: accounts }] = await Promise.all([
    ownerIds.length ? supabase.from("profiles").select("id, full_name").in("id", ownerIds) : Promise.resolve({ data: [] as { id: string; full_name: string }[] }),
    accountIds.length ? supabase.from("accounts").select("id, legal_name").in("id", accountIds) : Promise.resolve({ data: [] as { id: string; legal_name: string }[] }),
  ]);
  const names: Record<string, string> = Object.fromEntries([
    ...(owners ?? []).map((o) => [o.id, o.full_name] as const),
    ...(accounts ?? []).map((a) => [a.id, a.legal_name] as const),
  ]);

  return (
    <DuplicatesView kind={kind} kinds={allowed} counts={counts} groups={groups} records={records} names={names} />
  );
}
