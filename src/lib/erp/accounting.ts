/**
 * Contabilidad (plan de Marco, 16 dic 2026): reglas puras que comparten las pantallas de pólizas, reglas y periodos.
 * La base de datos vuelve a revisar todo (partida doble, periodos cerrados, cuentas que aceptan movimientos).
 */

export type Side = "cargo" | "abono";
export type AmountKey =
  | "total" | "base" | "iva" | "descuento" | "costo" | "gastos" | "base_aplicada" | "iva_aplicado" | "total_aplicado"
  | "utilidad_cambiaria" | "perdida_cambiaria";
export type AuxKind = "ninguno" | "cliente" | "proveedor" | "pedido" | "placa" | "banco" | "sipl" | "motivo" | "anticipo";
/** documento = tipo de cambio del movimiento; origen = el del documento que se aplica o cobra (anticipo, factura). */
export type FxBasis = "documento" | "origen";
export type RuleStatus = "sin_regla" | "por_validar" | "validada";
export type RuleGroup = "ventas" | "compras" | "inventario" | "bancos";
export type AccountClass = "activo" | "pasivo" | "capital" | "ingreso" | "costo" | "gasto" | "orden";

export const AMOUNT_KEYS: AmountKey[] = ["total", "base", "iva", "descuento", "costo", "gastos", "base_aplicada", "iva_aplicado", "total_aplicado", "utilidad_cambiaria", "perdida_cambiaria"];
export const AMOUNT_LABEL: Record<AmountKey, string> = {
  total: "Total", base: "Base (subtotal)", iva: "IVA", descuento: "Descuento", costo: "Costo de las placas", gastos: "Gastos capitalizados",
  base_aplicada: "Base aplicada del anticipo", iva_aplicado: "IVA aplicado del anticipo", total_aplicado: "Total aplicado del anticipo",
  utilidad_cambiaria: "Utilidad cambiaria", perdida_cambiaria: "Pérdida cambiaria",
};
export const AUX_KINDS: AuxKind[] = ["ninguno", "cliente", "proveedor", "pedido", "placa", "banco", "sipl", "motivo", "anticipo"];
export const AUX_LABEL: Record<AuxKind, string> = { ninguno: "—", cliente: "Cliente", proveedor: "Proveedor", pedido: "Pedido", placa: "Placa", banco: "Banco", sipl: "SIPL", motivo: "Motivo", anticipo: "Anticipo a proveedor" };
export const FX_BASES: FxBasis[] = ["documento", "origen"];
export const FX_BASIS_LABEL: Record<FxBasis, string> = { documento: "Del movimiento", origen: "De origen (anticipo o factura)" };
/** Importes que no se capturan: el motor pone ahí la diferencia cambiaria. */
export const AUTO_KEYS: AmountKey[] = ["utilidad_cambiaria", "perdida_cambiaria"];
export const RULE_GROUPS: RuleGroup[] = ["ventas", "compras", "inventario", "bancos"];
export const GROUP_LABEL: Record<RuleGroup, string> = { ventas: "Ventas", compras: "Compras", inventario: "Inventario", bancos: "Bancos" };
export const STATUS_LABEL: Record<RuleStatus, string> = { sin_regla: "Sin regla", por_validar: "Por validar", validada: "Validada" };
export const CLASSES: AccountClass[] = ["activo", "pasivo", "capital", "ingreso", "costo", "gasto", "orden"];
export const CLASS_LABEL: Record<AccountClass, string> = { activo: "Activo", pasivo: "Pasivo", capital: "Capital", ingreso: "Ingreso", costo: "Costo", gasto: "Gasto", orden: "Cuenta de orden" };
export const DATE_BASIS_LABEL: Record<string, string> = { evento: "la del movimiento", cfdi: "la del CFDI", deposito: "la del depósito o pago" };

/** Ejemplo del plan de Marco (entrega 1 de un pedido de $1,160,000 con anticipo del 70 %) para probar cada regla. */
export const SAMPLE_AMOUNTS: Record<AmountKey, number> = {
  total: 464000, base: 400000, iva: 64000, descuento: 0, costo: 250000, gastos: 30000,
  base_aplicada: 280000, iva_aplicado: 44800, total_aplicado: 324800, utilidad_cambiaria: 0, perdida_cambiaria: 0,
};
/** Importes de ejemplo que cuadran por regla (cuando el de la entrega no aplica). */
export const SAMPLE_BY_RULE: Partial<Record<string, Partial<Record<AmountKey, number>>>> = {
  V1: { total: 812000, base: 700000, iva: 112000 },
  V4: { total: 139200, iva: 19200 },
  V7: { total: 11600, base: 10000, iva: 1600 },
  C5: { costo: 280000, base: 250000, gastos: 30000 },
  B2: { total: 116, base: 100, iva: 16 },
  C8: { total: 30000, costo: 20000 },
};

export type RuleLine = { side: Side; account_code: string; account_code_usd?: string | null; amount_key: AmountKey; aux_kind: AuxKind; fx_basis?: FxBasis };

/** Prueba una regla con importes de ejemplo: cuánto suma cada lado y si cuadra. */
export function previewRule(lines: RuleLine[], amounts: Partial<Record<AmountKey, number>>) {
  const rows = lines.map((l) => {
    const amt = round2(Number(amounts[l.amount_key] ?? 0));
    return { ...l, debit: l.side === "cargo" ? amt : 0, credit: l.side === "abono" ? amt : 0 };
  });
  const debit = round2(rows.reduce((s, r) => s + r.debit, 0));
  const credit = round2(rows.reduce((s, r) => s + r.credit, 0));
  return { rows, debit, credit, balanced: debit > 0 && debit === credit };
}

export function sampleFor(rule: string): Partial<Record<AmountKey, number>> {
  return { ...SAMPLE_AMOUNTS, ...(SAMPLE_BY_RULE[rule] ?? {}) };
}

/** Problemas de una regla antes de guardarla (la base revisa lo mismo). */
export function ruleProblems(lines: RuleLine[]): string[] {
  const out: string[] = [];
  if (lines.length > 20) out.push("Máximo 20 renglones.");
  if (lines.some((l) => !l.account_code)) out.push("Elige la cuenta de cada renglón.");
  if (lines.length && (!lines.some((l) => l.side === "cargo") || !lines.some((l) => l.side === "abono"))) out.push("La regla necesita al menos un cargo y un abono.");
  if (lines.some((l) => (l.amount_key === "utilidad_cambiaria" && l.side !== "abono") || (l.amount_key === "perdida_cambiaria" && l.side !== "cargo")))
    out.push("La utilidad cambiaria va en abonos y la pérdida cambiaria en cargos.");
  return out;
}

export type ManualLine = { account_code: string; debit: number; credit: number };

/** Revisión de una póliza manual antes de mandarla. */
export function manualProblems(lines: ManualLine[], memo: string): string[] {
  const out: string[] = [];
  const used = lines.filter((l) => l.account_code || l.debit || l.credit);
  if (memo.trim().length < 10) out.push("Escribe por qué se hace la póliza (mínimo 10 caracteres).");
  if (used.length < 2) out.push("La póliza necesita al menos dos renglones.");
  if (used.some((l) => !l.account_code)) out.push("Elige la cuenta de cada renglón.");
  if (used.some((l) => (l.debit > 0) === (l.credit > 0))) out.push("Cada renglón lleva cargo o abono, no los dos.");
  const t = totals(used);
  if (t.debit !== t.credit) out.push("Los cargos y los abonos no cuadran.");
  return out;
}

export function totals(lines: { debit: number; credit: number }[]) {
  return { debit: round2(lines.reduce((s, l) => s + (Number(l.debit) || 0), 0)), credit: round2(lines.reduce((s, l) => s + (Number(l.credit) || 0), 0)) };
}

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** Primer día del mes como texto YYYY-MM-01, sin pasar por UTC. */
export function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

/** Los últimos `n` meses, del actual hacia atrás. */
export function lastMonths(n: number, now = new Date()): string[] {
  return Array.from({ length: n }, (_, i) => monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
}

/** Rango de fechas de un mes (YYYY-MM-01) para filtrar: [desde, hasta) */
export function monthRange(month: string): [string, string] {
  const [y, m] = month.split("-").map(Number);
  return [month, monthKey(new Date(y, m, 1))];
}

export type AccountNode = { code: string; parent_code: string | null };

/** Ordena el catálogo como árbol (padre y luego sus hijas) y da la profundidad de cada cuenta. */
export function treeOrder<T extends AccountNode>(accounts: T[]): (T & { depth: number })[] {
  const byParent = new Map<string | null, T[]>();
  const codes = new Set(accounts.map((a) => a.code));
  for (const a of accounts) {
    const p = a.parent_code && codes.has(a.parent_code) ? a.parent_code : null;
    byParent.set(p, [...(byParent.get(p) ?? []), a]);
  }
  for (const l of byParent.values()) l.sort((a, b) => a.code.localeCompare(b.code, "es", { numeric: true }));
  const out: (T & { depth: number })[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const a of byParent.get(parent) ?? []) {
      if (seen.has(a.code)) continue;
      seen.add(a.code);
      out.push({ ...a, depth });
      walk(a.code, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** Texto para buscar sin acentos ni mayúsculas. */
export const normText = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Meses de `from` a `to` (ambos YYYY-MM-01), en orden. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const [y, m] = from.split("-").map(Number);
  for (let d = new Date(y, m - 1, 1); monthKey(d) <= to && out.length < 240; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) out.push(monthKey(d));
  return out;
}

/** El siguiente mes por cerrar: el primero desde el arranque que no está cerrado (o el mes en curso). */
export function nextToClose(start: string, current: string, closed: Set<string>): string {
  return monthsBetween(start, current).find((m) => !closed.has(m)) ?? current;
}
