/**
 * Búsqueda de inventario (rediseño UX-1): estado de cada placa, cifras de las tarjetas de estado, búsqueda única
 * por material o por placa, y qué placas se pueden elegir para apartar o cotizar. Sin React: se prueba aparte.
 */
import type { ConditionStatus, LogisticsStatus, StockStatus } from "./inventory";

/** Lo mínimo de una placa (fila de v_stock_units) que necesita la búsqueda. */
export type SearchSlab = {
  id: string;
  serial: string;
  barcode: string | null;
  supplier_barcode: string | null;
  supplier_ref: string | null;
  block: string | null;
  bundle: string | null;
  status: StockStatus;
  logistics_status: LogisticsStatus;
  condition_status: ConditionStatus;
  qty_on_hand: number | string | null;
  pl_qty: number | string | null;
  unit_code: string;
  hold_by: string | null;
  alloc_order_status?: string | null;
  alloc_hold_until?: string | null;
};

export type SlabState = "disponible" | "apartada" | "pedido" | "transito";

export const isTransit = (r: Pick<SearchSlab, "logistics_status">) => r.logistics_status === "en_transito";
/** Cantidad de la placa: en tránsito, la de la lista de empaque; en bodega, el saldo de la bitácora. */
export const slabQty = (r: Pick<SearchSlab, "logistics_status" | "pl_qty" | "qty_on_hand">) => Number((isTransit(r) ? r.pl_qty : r.qty_on_hand) ?? 0);

/** ¿Es inventario actual? (no vendida, no dada de baja y con cantidad). */
export function isCurrent(r: SearchSlab): boolean {
  return r.status !== "vendida" && r.status !== "entregada" && r.condition_status !== "baja" && slabQty(r) > 0;
}

export function slabState(r: SearchSlab): SlabState {
  if (isTransit(r)) return "transito";
  if (r.status === "apartada") return "apartada";
  if (r.status === "asignada") return "pedido";
  return "disponible";
}

/** Días de `today` a `until` (AAAA-MM-DD). */
export function daysUntil(today: string, until: string): number {
  return Math.round((Date.parse(`${until}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}

/** ¿La placa en pedido por confirmar vence en 2 días o menos (o ya venció)? */
export function holdEndsSoon(r: SearchSlab, today: string): boolean {
  return r.status === "asignada" && r.alloc_order_status === "por_confirmar" && !!r.alloc_hold_until && daysUntil(today, r.alloc_hold_until) <= 2;
}

export type StateCounts = {
  disponible: { n: number; m2: number };
  apartada: { n: number; mine: number };
  pedido: { n: number; pending: number; soon: number };
  transito: { n: number; m2: number };
};

/** Cifras de las tarjetas de estado (solo inventario actual). */
export function stateCounts(rows: SearchSlab[], userId: string, today: string): StateCounts {
  const c: StateCounts = { disponible: { n: 0, m2: 0 }, apartada: { n: 0, mine: 0 }, pedido: { n: 0, pending: 0, soon: 0 }, transito: { n: 0, m2: 0 } };
  for (const r of rows) {
    if (!isCurrent(r)) continue;
    const m2 = r.unit_code === "M2" ? slabQty(r) : 0;
    switch (slabState(r)) {
      case "disponible": c.disponible.n++; c.disponible.m2 += m2; break;
      case "apartada": c.apartada.n++; if (r.hold_by === userId) c.apartada.mine++; break;
      case "pedido":
        c.pedido.n++;
        if (r.alloc_order_status === "por_confirmar") c.pedido.pending++;
        if (holdEndsSoon(r, today)) c.pedido.soon++;
        break;
      case "transito": c.transito.n++; c.transito.m2 += m2; break;
    }
  }
  return c;
}

const norm = (v: string | null | undefined) => (v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** ¿El texto buscado coincide con un dato propio de la placa (serie, código, bloque, bundle o núm. del proveedor)? */
export function slabMatches(r: SearchSlab, q: string): boolean {
  const t = norm(q.trim());
  if (!t) return false;
  return [r.serial, r.barcode, r.supplier_barcode, r.block, r.bundle, r.supplier_ref].some((v) => norm(v).includes(t));
}

/** ¿El texto buscado coincide con el material (nombre, SKU, material, colección o alias)? */
export function productMatches(fields: (string | null | undefined)[], q: string): boolean {
  const t = norm(q.trim());
  if (!t) return true;
  return fields.some((v) => norm(v).includes(t));
}

/**
 * Lectura de un escáner o una serie exacta: la única placa cuyo código, código del proveedor o serie es
 * exactamente lo buscado (sin importar mayúsculas). Si hay cero o varias, no hay coincidencia exacta.
 */
export function exactSlab<T extends SearchSlab>(rows: T[], q: string): T | null {
  const t = norm(q.trim());
  if (!t) return null;
  const hits = rows.filter((r) => [r.barcode, r.supplier_barcode, r.serial].some((v) => v && norm(v) === t));
  return hits.length === 1 ? hits[0] : null;
}

export type Pickable = { hold: boolean; quote: boolean };

/**
 * Qué se puede hacer con la placa si se elige: apartar (solo disponibles en bodega y en buen estado) o agregar a
 * una cotización (disponibles, o apartadas por la misma persona).
 */
export function pickable(r: SearchSlab, userId: string): Pickable {
  const ready = isCurrent(r) && !isTransit(r) && r.condition_status === "buena";
  if (!ready) return { hold: false, quote: false };
  if (r.status === "disponible") return { hold: true, quote: true };
  if (r.status === "apartada" && r.hold_by === userId) return { hold: false, quote: true };
  return { hold: false, quote: false };
}

// ---------------------------------------------------------------------------
// Línea de vida de la placa (ficha, UX-2): recibida → apartada → pedido → surtida → entregada
// ---------------------------------------------------------------------------
export type LifeStepState = "hecho" | "actual" | "pendiente" | "omitido";
export type LifeStep = { key: "recibida" | "apartada" | "pedido" | "surtida" | "entregada"; label: string; date: string | null; state: LifeStepState };

export type LifeInput = {
  transit: boolean;
  receivedOn: string | null;
  status: StockStatus;
  heldAt: string | null;
  orderFolio: string | null;
  delivery: { status: string; folio: string | null; date: string | null } | null;
  exitDate: string | null;
};

/**
 * Dónde va la placa. «Omitido» = un paso que no se dio (p. ej. pasó directo al pedido sin apartarse);
 * «actual» = el último paso dado.
 */
export function lifeSteps(x: LifeInput): LifeStep[] {
  const delivered = x.status === "entregada" || x.status === "vendida" || x.delivery?.status === "entregada";
  const picked = delivered || x.delivery?.status === "surtida" || x.delivery?.status === "por_surtir";
  const ordered = picked || x.status === "asignada" || !!x.orderFolio;
  const held = x.status === "apartada";
  const done = {
    recibida: !x.transit,
    apartada: held,
    pedido: ordered,
    surtida: delivered || x.delivery?.status === "surtida",
    entregada: delivered,
  };
  const steps: LifeStep[] = [
    { key: "recibida", label: x.transit ? "En tránsito" : "Recibida", date: x.transit ? null : x.receivedOn, state: "pendiente" },
    { key: "apartada", label: "Apartada", date: held ? x.heldAt : null, state: "pendiente" },
    { key: "pedido", label: x.orderFolio ? `Pedido ${x.orderFolio}` : "Pedido", date: null, state: "pendiente" },
    { key: "surtida", label: x.delivery?.status === "por_surtir" ? "Por surtir" : "Surtida", date: null, state: "pendiente" },
    { key: "entregada", label: "Entregada", date: delivered ? (x.delivery?.date ?? x.exitDate) : null, state: "pendiente" },
  ];
  let last = -1;
  steps.forEach((s, i) => { if (done[s.key]) last = i; });
  return steps.map((s, i) => {
    if (i === 0 && x.transit) return { ...s, state: "actual" };
    if (done[s.key]) return { ...s, state: i === last ? "actual" : "hecho" };
    return { ...s, state: i < last ? "omitido" : "pendiente" };
  });
}
