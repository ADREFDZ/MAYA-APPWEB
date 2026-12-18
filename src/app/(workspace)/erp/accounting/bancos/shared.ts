/** Bancos (ADR-133): quién ve y quién concilia, y los tipos que devuelve la base. La base vuelve a revisarlo. */
export const canReadBanks = (p: Set<string>) => p.has("finance.read") || p.has("finance.payables.manage") || p.has("finance.receivables.manage");
export const canManageBanks = (p: Set<string>) => p.has("finance.payables.manage") || p.has("finance.receivables.manage");

export type BankKind = "banco" | "inversion" | "caja";
export type BankOverview = {
  id: string;
  bank_name: string;
  currency_code: string;
  last4: string | null;
  ledger_account: string | null;
  kind: BankKind;
  statement_format: "banbajio" | "monex" | "actinver" | null;
  opening_date: string | null;
  book: number;
  last_closed: string | null;
  open_statement: { id: string; period_start: string } | null;
  pending_lines: number;
};

export type MatchKind = "cobro" | "pago" | "movimiento";
export type DocRef = { folio: string; label: string | null; date: string };
export type StatementLineRow = {
  id: string;
  n: number;
  date: string;
  description: string;
  detail: string | null;
  direction: "abono" | "cargo";
  amount: number;
  reference: string | null;
  tracking: string | null;
  counterparty: string | null;
  match_kind: MatchKind | null;
  match_id: string | null;
  match_mode: "auto" | "manual" | null;
  match: DocRef | null;
  suggest_kind: MatchKind | null;
  suggest_id: string | null;
  suggest: DocRef | null;
};
export type BookEntry = { kind: MatchKind; id: string; date: string; direction: "abono" | "cargo"; amount: number; folio: string; label: string | null; reference: string | null };
export type StatementTotals = { book: number; transit_in: number; transit_out: number; adjusted: number; difference: number; unmatched: number; suggested: number };
export type StatementDetail = {
  id: string;
  bank_account_id: string;
  bank_name: string;
  currency_code: string;
  last4: string | null;
  period_start: string;
  period_end: string;
  file_name: string | null;
  status: "en_revision" | "cerrado";
  closed_at: string | null;
  closed_by: string | null;
  opening: number;
  deposits: number;
  charges: number;
  closing: number;
  totals: StatementTotals;
  lines: StatementLineRow[];
  book_only: BookEntry[];
};
export type StatementSummary = { id: string; period_start: string; period_end: string; status: "en_revision" | "cerrado"; opening: number; deposits: number; charges: number; closing: number; closed_at: string | null; lines: number; unmatched: number };

export type LineState = "ok" | "sug" | "bank";
export const lineState = (l: StatementLineRow): LineState => (l.match_id ? "ok" : l.suggest_id ? "sug" : "bank");

const n = (v: unknown) => Number(v ?? 0);
export function normalizeStatement(d: StatementDetail): StatementDetail {
  return {
    ...d,
    opening: n(d.opening), deposits: n(d.deposits), charges: n(d.charges), closing: n(d.closing),
    totals: { book: n(d.totals.book), transit_in: n(d.totals.transit_in), transit_out: n(d.totals.transit_out), adjusted: n(d.totals.adjusted), difference: n(d.totals.difference), unmatched: n(d.totals.unmatched), suggested: n(d.totals.suggested) },
    lines: d.lines.map((l) => ({ ...l, amount: n(l.amount) })),
    book_only: d.book_only.map((b) => ({ ...b, amount: n(b.amount) })),
  };
}

/** «Diciembre de 2026» a partir de «2026-12-01»; `inSentence` lo deja en minúscula para usarlo dentro de una frase. */
export function monthLabel(iso: string, inSentence = false, locale = "es-MX") {
  const s = new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(locale, { month: "long", year: "numeric" });
  return inSentence ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

/** Pestaña con la que abre una conciliación: lo que pide atención primero. */
export function firstTab(t: { unmatched: number; suggested: number }): "revisar" | "banco" | "todos" {
  return t.suggested > 0 ? "revisar" : t.unmatched > 0 ? "banco" : "todos";
}

export const MOVEMENT_KINDS = ["comision", "iva_comision", "interes", "otro"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
export const MOVEMENT_LABEL: Record<MovementKind, string> = { comision: "Comisión bancaria", iva_comision: "IVA de la comisión", interes: "Intereses", otro: "Otro (elegir cuenta)" };
/** Propuesta de tipo según la descripción del banco. */
export function guessMovementKind(description: string, direction: "abono" | "cargo"): MovementKind {
  const d = description.toUpperCase();
  if (direction === "abono") return /INTER[EÉ]S/.test(d) ? "interes" : "otro";
  if (/IVA/.test(d) && /COMISI|COMIS/.test(d)) return "iva_comision";
  if (/IVA TRASLADADO|^IVA\b/.test(d)) return "iva_comision";
  if (/COMISI/.test(d)) return "comision";
  return "otro";
}
