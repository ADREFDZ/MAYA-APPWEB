/** Tipos y columnas de pedidos de venta (Sale Order de SPS, Fase 2, ADR-042). */
export type OrderStatus = "por_confirmar" | "confirmado" | "cerrado" | "cancelado";
export type FulfillmentType = "entrega" | "recoge" | "dropship";

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  por_confirmar: "Por confirmar (sin anticipo)",
  confirmado: "Confirmado",
  cerrado: "Cerrado",
  cancelado: "Cancelado",
};
export const ORDER_STATUS_TONE: Record<OrderStatus, "neutral" | "warning" | "info" | "ok" | "danger"> = {
  por_confirmar: "warning",
  confirmado: "ok",
  cerrado: "neutral",
  cancelado: "danger",
};
/** Igual que SPS: Delivery, Pickup, Dropship. */
export const FULFILLMENT_LABEL: Record<FulfillmentType, string> = {
  entrega: "Entrega (Delivery)",
  recoge: "Recoge el cliente (Pickup)",
  dropship: "Directo del proveedor (Dropship)",
};
export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  transferencia: "Transferencia",
  cheque: "Cheque",
  efectivo: "Efectivo",
  tarjeta: "Tarjeta",
  otro: "Otro",
};

/** End-Use Segment de SPS. */
export const SEGMENT_LABEL: Record<string, string> = {
  arquitecto: "Arquitecto",
  interiorista: "Interiorista",
  constructor: "Constructor",
  desarrollador: "Desarrollador",
  particular: "Particular",
  distribuidor: "Distribuidor",
  otro: "Otro",
};
/** Project Type de SPS: STOCK se surte de bodega; ORIGIN se importa para el pedido. */
export const PROJECT_TYPE_LABEL: Record<string, string> = { stock: "Stock (bodega)", origen: "Origen (importación)" };

export type OrderNote = { id: string; body: string; created_at: string; created_by: string | null };

export type OrderRow = {
  id: string;
  folio: string;
  quote_id: string | null;
  /** Anticipo mínimo acordado en el deal (ADR-060); vacío = el general. */
  min_deposit_pct?: number | null;
  deal_id: string | null;
  account_id: string;
  contact_id: string | null;
  owner_id: string;
  secondary_owner_id: string | null;
  /** Fecha límite de las placas asignadas mientras está por confirmar (ADR-066). */
  hold_until?: string | null;
  warehouse_id: string | null;
  end_use_segment: string | null;
  project_type: "stock" | "origen";
  exchange_rate: number | null;
  fulfillment_type: FulfillmentType;
  status: OrderStatus;
  created_by: string | null;
  currency_code: string;
  tax_code: string;
  payment_terms_code: string | null;
  subtotal: number;
  discount_total: number;
  tax_total: number;
  total: number;
  paid_total: number;
  project_name: string | null;
  customer_po: string | null;
  ship_to: string | null;
  requested_date: string | null;
  notes: string | null;
  confirmed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
  accounts?: { legal_name: string; trade_name: string | null; credit_blocked: boolean | null; code: string | null; customer_number?: number | null; sales_lock_note?: string | null; sales_alert_note?: string | null; po_required?: boolean | null } | null;
  deals?: { code: string; name: string; stage: string } | null;
  quotes?: { folio: string; created_at: string } | null;
};
export const ORDER_SELECT =
  "id, folio, quote_id, deal_id, min_deposit_pct, account_id, contact_id, owner_id, secondary_owner_id, warehouse_id, end_use_segment, project_type, exchange_rate, fulfillment_type, status, currency_code, tax_code, payment_terms_code, subtotal, discount_total, tax_total, total, paid_total, project_name, customer_po, ship_to, requested_date, notes, confirmed_at, cancelled_at, cancel_reason, hold_until, created_at, created_by, updated_at, accounts(legal_name, trade_name, credit_blocked, code, customer_number, sales_lock_note, sales_alert_note, po_required), deals(code, name, stage), quotes(folio, created_at)";

export type OrderLine = {
  id: string;
  position: number;
  line_kind: "piedra" | "sobre_pedido" | "accesorio" | "otro";
  product_id: string | null;
  description: string;
  unit_code: string;
  qty: number;
  unit_price: number;
  discount_pct: number;
  line_subtotal: number;
  line_discount: number;
  line_total: number;
  notes: string | null;
  products?: { sku: string; image_path?: string | null } | null;
};
export const ORDER_LINE_SELECT =
  "id, position, line_kind, product_id, description, unit_code, qty, unit_price, discount_pct, line_subtotal, line_discount, line_total, notes, products(sku, image_path)";

export type Allocation = {
  id: string;
  order_line_id: string;
  stock_unit_id: string;
  status: "activa" | "liberada" | "entregada";
  allocated_at: string;
  allocated_by: string | null;
  released_at: string | null;
  release_reason: string | null;
};

export type Payment = {
  id: string;
  folio: string;
  received_on: string;
  amount: number;
  currency_code: string;
  exchange_rate: number | null;
  method: string;
  reference: string | null;
  deposit_to: string | null;
  invoice_id: string | null;
  notes: string | null;
  status: "registrado" | "anulado";
  voided_on: string | null;
  void_reason: string | null;
  created_by: string | null;
};

/** Saldo por cobrar del pedido (total − anticipos vigentes). */
export const orderBalance = (o: Pick<OrderRow, "total" | "paid_total">) => Math.round((Number(o.total) - Number(o.paid_total)) * 100) / 100;
