/**
 * Costo final y precio sugerido (ADR-116), como la hoja de rentabilidad del equipo:
 * margen = (precio − costo final) ÷ precio, antes de la comisión.
 * Precio mínimo = costo ÷ (1 − margen mínimo) · sugerido de lista = costo ÷ (1 − margen de lista).
 * La comisión es un % de la rentabilidad (precio sin IVA − costo final).
 */

export type PriceSettings = { min_margin_imported: number; min_margin_national: number; list_margin: number; commission_pct: number };

export const DEFAULT_PRICE_SETTINGS: PriceSettings = { min_margin_imported: 0.3, min_margin_national: 0.2, list_margin: 0.5, commission_pct: 0.1 };

/** Lo que devuelve `erp_product_pricing` (solo quien ve costos). Costos y precios en MXN por unidad del producto. */
export type ProductPricing = {
  product_id: string;
  cost: number;
  basis: "existencia" | "ultimo";
  slabs: number;
  qty: number;
  is_national: boolean;
  min_margin: number;
  min_price: number;
  suggested_price: number;
};

export function toPricing(r: Record<string, unknown>): ProductPricing {
  return {
    product_id: String(r.product_id),
    cost: Number(r.cost),
    basis: r.basis === "existencia" ? "existencia" : "ultimo",
    slabs: Number(r.slabs ?? 0),
    qty: Number(r.qty ?? 0),
    is_national: !!r.is_national,
    min_margin: Number(r.min_margin),
    min_price: Number(r.min_price),
    suggested_price: Number(r.suggested_price),
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Precio que deja exactamente ese margen. Sin costo o con margen inválido, null. */
export function priceForMargin(cost: number | null | undefined, margin: number): number | null {
  if (cost == null || !(cost > 0) || !(margin >= 0) || margin >= 1) return null;
  return round2(cost / (1 - margin));
}

/** Margen de un precio (fracción, p. ej. 0.3). Sin precio, null. */
export function marginOf(price: number | null | undefined, cost: number | null | undefined): number | null {
  if (price == null || !(price > 0) || cost == null || !(cost > 0)) return null;
  return (price - cost) / price;
}

/** Margen mínimo según el origen del material. */
export function minMarginFor(isNational: boolean, s: PriceSettings): number {
  return isNational ? s.min_margin_national : s.min_margin_imported;
}

/** Rentabilidad de una venta y la comisión estimada sobre ella (nunca negativa). */
export function profitability(revenue: number, cost: number, commissionPct: number) {
  const profit = round2(revenue - cost);
  const commission = round2(Math.max(0, profit) * commissionPct);
  return { profit, margin: revenue > 0 ? profit / revenue : null, commission, net: round2(profit - commission) };
}

/** «30%» a partir de 0.3, con un decimal solo si hace falta. */
export function pct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const v = Math.round(n * 1000) / 10;
  return `${Number.isInteger(v) ? v : v.toFixed(1)}%`;
}

/** Precio neto de una línea con su descuento. */
export function netPrice(unitPrice: number, discountPct: number): number {
  return round2(Number(unitPrice || 0) * (1 - Number(discountPct || 0) / 100));
}
