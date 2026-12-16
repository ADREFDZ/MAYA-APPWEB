import type { AccountClass, AmountKey, AuxKind, FxBasis, RuleGroup, RuleStatus, Side } from "@/lib/erp/accounting";

export type AccountRow = {
  code: string; name: string; parent_code: string | null; class: AccountClass; nature: "deudora" | "acreedora";
  currency_code: "MXN" | "USD" | "EUR"; sat_code: string | null; link_kind: AuxKind; accepts_entries: boolean; is_active: boolean; source: string;
};
export const ACCOUNT_FIELDS = "code, name, parent_code, class, nature, currency_code, sat_code, link_kind, accepts_entries, is_active, source";

export type RuleRow = {
  code: string; grp: RuleGroup; name: string; trigger_text: string; date_basis: string; status: RuleStatus; notes: string;
  position: number; validated_at: string | null; updated_at: string; cfdi_relation: string | null;
};
export const RULE_FIELDS = "code, grp, name, trigger_text, date_basis, status, notes, position, validated_at, updated_at, cfdi_relation";

export type RuleLineRow = { id: string; rule_code: string; position: number; side: Side; account_code: string; account_code_usd: string | null; amount_key: AmountKey; aux_kind: AuxKind; fx_basis: FxBasis };
export const RULE_LINE_FIELDS = "id, rule_code, position, side, account_code, account_code_usd, amount_key, aux_kind, fx_basis";

export type EntryRow = {
  id: string; folio: string; entry_date: string; period: string; origin: "regla" | "manual" | "reversa"; rule_code: string | null;
  source_type: string | null; source_id: string | null; source_label: string | null; memo: string; cfdi_uuid: string | null;
  reverses_id: string | null; reversed_by_id: string | null; total: number; created_at: string;
};
export const ENTRY_FIELDS = "id, folio, entry_date, period, origin, rule_code, source_type, source_id, source_label, memo, cfdi_uuid, reverses_id, reversed_by_id, total, created_at";

export type EntryLineRow = { id: string; position: number; account_code: string; aux_kind: string; aux_label: string | null; debit: number; credit: number; currency_code: string; fx_rate: number; amount_fx: number | null; memo: string | null };
export const ENTRY_LINE_FIELDS = "id, position, account_code, aux_kind, aux_label, debit, credit, currency_code, fx_rate, amount_fx, memo";

export type PeriodRow = { period: string; status: "abierto" | "cerrado"; closed_at: string | null; reopened_at: string | null; reopen_reason: string | null };
export const PERIOD_FIELDS = "period, status, closed_at, reopened_at, reopen_reason";

/** A dónde lleva el documento de una póliza. */
export function sourceHref(type: string | null, id: string | null): string | null {
  if (!type || !id) return null;
  if (type === "pedido") return `/erp/sales/pedidos/${id}`;
  if (type === "sipl" || type === "recepcion") return `/erp/purchases/sipl/${id}`;
  if (type === "factura_servicio") return `/erp/purchases/gastos/${id}`;
  if (type === "ajuste") return "/erp/inventory/ajustes";
  return null;
}

export const money = (n: number | string | null | undefined) =>
  Number(n ?? 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
