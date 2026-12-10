/**
 * Recepción guiada de contenedores (I-3, ADR-072): reglas puras para la pantalla de recepción.
 * La base de datos decide lo que entra a existencia; esto solo sugiere qué medir y resume el avance.
 */

export type CheckResult = "bien" | "danada" | "falta";
export type ReceivingRules = { sample_per_block: number; measure_wins: "real" | "packing_list"; damaged_to: "danada" | "pendiente_inspeccion" };
export const DEFAULT_RULES: ReceivingRules = { sample_per_block: 2, measure_wins: "real", damaged_to: "danada" };

export const RESULT_LABEL: Record<CheckResult, string> = { bien: "Llegó bien", danada: "Dañada", falta: "No llegó" };

type Slab = { id: string; block: string | null };

/** Agrupa las placas por bloque conservando el orden en que llegan (sin bloque → «Sin bloque»). */
export function byBlock<T extends Slab>(slabs: T[]): { block: string; slabs: T[] }[] {
  const m = new Map<string, T[]>();
  for (const s of slabs) {
    const k = s.block?.trim() || "Sin bloque";
    m.set(k, [...(m.get(k) ?? []), s]);
  }
  return [...m].map(([block, list]) => ({ block, slabs: list }));
}

/**
 * Placas sugeridas para medir: `n` por bloque repartidas a lo largo del bloque (primera, última y en medio),
 * porque las medidas cambian de una punta a otra del bloque.
 */
export function sampleIds<T extends Slab>(slabs: T[], n: number): Set<string> {
  const out = new Set<string>();
  if (n <= 0) return out;
  for (const { slabs: list } of byBlock(slabs)) {
    if (list.length <= n) {
      list.forEach((s) => out.add(s.id));
      continue;
    }
    if (n === 1) {
      out.add(list[Math.floor((list.length - 1) / 2)].id);
      continue;
    }
    for (let i = 0; i < n; i++) out.add(list[Math.round((i * (list.length - 1)) / (n - 1))].id);
  }
  return out;
}

export type CheckRow = { result: CheckResult; qty: number | null };

/** Resumen de la recepción: revisadas, por resultado y m² del packing list contra lo que entra. */
export function receiptSummary(units: { id: string; plQty: number }[], checks: Record<string, CheckRow | undefined>, rules: ReceivingRules) {
  let ok = 0, damaged = 0, missing = 0, plQty = 0, inQty = 0;
  for (const u of units) {
    plQty += u.plQty;
    const c = checks[u.id];
    if (!c) continue;
    if (c.result === "falta") {
      missing++;
      continue;
    }
    if (c.result === "bien") ok++;
    else damaged++;
    inQty += rules.measure_wins === "real" && c.qty != null ? c.qty : u.plQty;
  }
  const checked = ok + damaged + missing;
  return { total: units.length, checked, pending: units.length - checked, ok, damaged, missing, plQty, inQty, done: units.length > 0 && checked === units.length };
}

/** Busca una placa por lo que lee el escáner: código MSI, serie, código del proveedor o número del proveedor. */
export function findByScan<T extends { serial: string; barcode: string | null; supplier_barcode: string | null; supplier_ref: string | null }>(slabs: T[], raw: string): T | null {
  const q = raw.trim().toLowerCase();
  if (!q) return null;
  return slabs.find((s) => [s.barcode, s.serial, s.supplier_barcode, s.supplier_ref].some((v) => v?.toLowerCase() === q)) ?? null;
}
