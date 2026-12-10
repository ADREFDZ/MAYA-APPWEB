import { createClient } from "@/lib/supabase/server";
import type { CrmKind, OptionList } from "./config";
import { parseLayout } from "./layout";

export type CrmOption = { id: string; list: OptionList; code: string; label: string; position: number; is_active: boolean; color?: string | null };
export type Seller = { id: string; name: string };
export type BoardAlert = { id: string; severity: string; title: string };

const SELECT: Record<CrmKind, string> = {
  lead: "id, code, name, stage, stage_changed_at, next_follow_up, owner_id, origin, client_type, location, whatsapp_e164, email, instagram, quote_sps, disqualify_reason, comments, comments_aa, project, company, contact_name, assigned_at, assigned_by, past_comments, updated_at, updated_by, created_by, deal_id, source_request_id, custom_fields, created_at, deal:deals!leads_deal_fk(code, stage)",
  deal: "id, code, lead_id, name, stage, stage_changed_at, next_follow_up, owner_id, business_line, value_mxn, value_usd, expected_close, forecast, samples, quote_sps, contact_name, amount_paid, so_sps, loss_reason, quote_sent_at, comments, comments_aa, location, sps_mxn, closed_at, negocio, project_type, advance_pct, custom_fields, created_at, created_by, updated_at, updated_by, account_id, contact_id, opportunity_number, value_source, value_ref, value_quote_id, value_order_id, value_currency, value_fx_rate, value_fx_date, contact:contacts!deals_contact_id_fkey(first_name, last_name)",
};

/** Registros, listas, vendedores y alertas para un tablero (RLS decide qué ve cada quien). */
export async function loadBoard(kind: CrmKind) {
  const supabase = await createClient();
  const [records, options, people, alerts, settings, views] = await Promise.all([
    supabase
      .from(kind === "lead" ? "leads" : "deals")
      .select(SELECT[kind])
      .order("created_at", { ascending: false })
      .limit(2000),
    supabase.from("crm_options").select("id, list, code, label, position, is_active, color").order("position"),
    loadPeople(),
    supabase.from("crm_alerts").select("id, severity, title").eq("entity", kind),
    supabase.from("crm_board_settings").select("layout").eq("kind", kind).maybeSingle(),
    supabase.from("crm_user_views").select("id, kind, name, config, position").eq("kind", kind).order("position"),
  ]);

  const alertsById: Record<string, BoardAlert[]> = {};
  for (const a of (alerts.data ?? []) as BoardAlert[]) (alertsById[a.id] ??= []).push(a);

  return {
    records: (records.data ?? []) as unknown as (Record<string, unknown> & { id: string; stage: string })[],
    options: (options.data ?? []) as CrmOption[],
    sellers: people.sellers,
    names: people.names,
    alertsById,
    layout: parseLayout(settings.data?.layout),
    views: (views.data ?? []) as { id: string; kind: CrmKind; name: string; config: Record<string, unknown>; position: number }[],
    error: records.error ? "No se pudieron cargar los registros." : null,
  };
}

/**
 * Personas para los tableros (función crm_people): `sellers` son solo vendedores (filtro y asignación);
 * `names` sirve para mostrar el nombre de cualquier responsable.
 */
export async function loadPeople(): Promise<{ sellers: Seller[]; names: Record<string, string> }> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("crm_people");
  const rows = (data ?? []) as { id: string; name: string; is_seller: boolean }[];
  return {
    sellers: rows.filter((r) => r.is_seller).map((r) => ({ id: r.id, name: r.name })),
    names: Object.fromEntries(rows.map((r) => [r.id, r.name])),
  };
}

/** Solo vendedores (filtros). */
export async function loadSellers(): Promise<Seller[]> {
  return (await loadPeople()).sellers;
}
