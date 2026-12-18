import type { createClient } from "@/lib/supabase/server";
import type { OpenItem } from "@/lib/erp/receivables";

/** Quién ve la cartera (ADR-130): Finanzas, Dirección, Contador y Administración. La base vuelve a revisarlo. */
export const canReadReceivables = (p: Set<string>) => p.has("finance.read") || p.has("finance.receivables.manage");

/** Partidas abiertas al corte, con importes como número. */
export async function loadOpenItems(supabase: Awaited<ReturnType<typeof createClient>>, asOf: string, account?: string) {
  const { data, error } = await supabase.rpc("erp_receivables_open", { p_as_of: asOf, p_account: account ?? null });
  const items = ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    ...(r as unknown as OpenItem),
    credit_days: Number(r.credit_days ?? 0),
    credit_limit: r.credit_limit === null || r.credit_limit === undefined ? null : Number(r.credit_limit),
    total: Number(r.total),
    paid: Number(r.paid),
    balance: Number(r.balance),
  }));
  return { items, error };
}

/** «AAAA-MM-DD» válido y no futuro; si no, hoy. */
export function parseDay(v: string | undefined, today: string) {
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && v <= today ? v : today;
}
