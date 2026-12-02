/** Tipos y columnas de cotizaciones (Fase 2, ADR-038). */
export type QuoteStatus = "borrador" | "por_aprobar" | "aprobada" | "enviada" | "aceptada" | "rechazada" | "cancelada" | "reemplazada";

export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = {
  borrador: "Borrador",
  por_aprobar: "Descuento por aprobar",
  aprobada: "Lista para enviar",
  enviada: "Enviada",
  aceptada: "Aceptada",
  rechazada: "Rechazada por el cliente",
  cancelada: "Cancelada",
  // Otra versión del mismo deal fue aceptada (ADR-058).
  reemplazada: "Reemplazada",
};
export const QUOTE_STATUS_TONE: Record<QuoteStatus, "neutral" | "warning" | "info" | "ok" | "danger"> = {
  borrador: "neutral",
  por_aprobar: "warning",
  aprobada: "info",
  enviada: "info",
  aceptada: "ok",
  rechazada: "danger",
  cancelada: "neutral",
  reemplazada: "neutral",
};

export type QuoteRow = {
  id: string;
  deal_id: string;
  version: number;
  folio: string;
  account_id: string;
  contact_id: string | null;
  owner_id: string;
  currency_code: string;
  tax_code: string;
  payment_terms_code: string | null;
  status: QuoteStatus;
  needs_approval: boolean;
  subtotal: number;
  discount_total: number;
  tax_total: number;
  total: number;
  notes: string | null;
  internal_notes: string | null;
  copied_from: string | null;
  approved_by: string | null;
  approval_notes: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
  // Como la cotización de SPS (ADR-048)
  expiry_date: string | null;
  customer_po: string | null;
  project_name: string | null;
  fulfillment_type: "entrega" | "recoge" | "dropship";
  ship_to: string | null;
  end_use_segment: string | null;
  project_type: "stock" | "origen";
  secondary_owner_id: string | null;
  deals?: { code: string; name: string; stage: string } | null;
  accounts?: { legal_name: string; trade_name: string | null; is_generic?: boolean | null } | null;
};
export const QUOTE_SELECT =
  "id, deal_id, version, folio, account_id, contact_id, owner_id, currency_code, tax_code, payment_terms_code, status, needs_approval, subtotal, discount_total, tax_total, total, notes, internal_notes, copied_from, approved_by, approval_notes, sent_at, created_at, updated_at, expiry_date, customer_po, project_name, fulfillment_type, ship_to, end_use_segment, project_type, secondary_owner_id, deals(code, name, stage), accounts(legal_name, trade_name, is_generic)";

export type LineKind = "piedra" | "sobre_pedido" | "accesorio" | "otro";
export const LINE_KIND_LABEL: Record<LineKind, string> = { piedra: "Piedra", sobre_pedido: "Sobre pedido", accesorio: "Accesorio", otro: "Otro" };

export type QuoteLine = {
  id?: string;
  line_kind: LineKind;
  product_id: string | null;
  description: string;
  unit_code: string;
  qty: number;
  unit_price: number;
  discount_pct: number;
  notes: string | null;
  stock_unit_ids: string[];
  /** «Sold as» de SPS: se imprime la descripción en lugar del nombre del producto. */
  sold_as: boolean;
  /** «Hide line» de SPS: no se imprime (su importe sí cuenta). */
  hide_line: boolean;
  /** Nota para Compras (proveedor, medidas a pedir…). No sale en la cotización. */
  purchasing_note: string | null;
};

export const money = (n: number | string | null | undefined, cur: string) =>
  new Intl.NumberFormat("es-MX", { style: "currency", currency: cur, minimumFractionDigits: 2 }).format(Number(n ?? 0));

/** Importes de una línea, igual que la base de datos (redondeo a centavos por línea). */
export function lineAmounts(l: Pick<QuoteLine, "qty" | "unit_price" | "discount_pct">) {
  const sub = Math.round(Number(l.qty) * Number(l.unit_price) * 100) / 100;
  const dis = Math.round(sub * Number(l.discount_pct) ) / 100;
  return { sub, dis, total: Math.round((sub - dis) * 100) / 100 };
}
