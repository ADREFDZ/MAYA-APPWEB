/** Hoja de surtido y remisión (Pick Ticket / Delivery Slip de SPS, ADR-045). */
export type DeliveryStatus = "por_surtir" | "surtida" | "entregada" | "cancelada";

export const DELIVERY_STATUS_LABEL: Record<DeliveryStatus, string> = {
  por_surtir: "Por surtir",
  surtida: "Surtida · por facturar y cobrar",
  entregada: "Entregada",
  cancelada: "Cancelada",
};
export const DELIVERY_STATUS_TONE: Record<DeliveryStatus, "neutral" | "warning" | "info" | "ok" | "danger"> = {
  por_surtir: "warning",
  surtida: "info",
  entregada: "ok",
  cancelada: "neutral",
};

export type DeliveryRow = {
  id: string;
  folio: string;
  order_id: string;
  warehouse_id: string | null;
  status: DeliveryStatus;
  fulfillment_type: "entrega" | "recoge" | "dropship";
  requested_date: string | null;
  ship_to: string | null;
  notes: string | null;
  balance_at_release: number | null;
  authorized_by: string | null;
  authorized_at: string | null;
  authorization_note: string | null;
  prepared_at: string | null;
  prepared_by: string | null;
  delivered_on: string | null;
  delivered_by: string | null;
  received_by_name: string | null;
  vehicle: string | null;
  driver: string | null;
  delivery_notes: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  created_by: string | null;
  updated_at: string;
  sales_orders?: {
    folio: string;
    account_id: string;
    owner_id: string;
    project_name: string | null;
    customer_po: string | null;
    total: number;
    paid_total: number;
    currency_code: string;
    status: string;
    project_type: string;
    accounts: { legal_name: string; trade_name: string | null; customer_number: number | null } | null;
  } | null;
  warehouses?: { code: string } | null;
};
export const DELIVERY_SELECT =
  "id, folio, order_id, warehouse_id, status, fulfillment_type, requested_date, ship_to, notes, balance_at_release, authorized_by, authorized_at, authorization_note, prepared_at, prepared_by, delivered_on, delivered_by, received_by_name, vehicle, driver, delivery_notes, cancelled_at, cancel_reason, created_at, created_by, updated_at, sales_orders(folio, account_id, owner_id, project_name, customer_po, total, paid_total, currency_code, status, project_type, accounts(legal_name, trade_name, customer_number)), warehouses(code)";

export type DeliveryLine = {
  id: string;
  order_line_id: string;
  stock_unit_id: string | null;
  allocation_id: string | null;
  qty: number;
  unit_code: string;
  sales_order_lines?: { description: string; position: number; line_kind: string; products: { sku: string } | null } | null;
};
export const DELIVERY_LINE_SELECT = "id, order_line_id, stock_unit_id, allocation_id, qty, unit_code, sales_order_lines(description, position, line_kind, products(sku))";

/** Placas de la remisión con sus datos físicos (de v_stock_units). */
export type DeliverySlab = {
  id: string;
  serial: string;
  barcode: string | null;
  block: string | null;
  bundle: string | null;
  supplier_ref: string | null;
  length_cm: number | null;
  width_cm: number | null;
  warehouse_code: string | null;
  location_code: string | null;
};
export const DELIVERY_SLAB_SELECT = "id, serial, barcode, block, bundle, supplier_ref, length_cm, width_cm, warehouse_code, location_code";

/** Devoluciones físicas (ADR-049). */
export const RETURN_REASON_LABEL: Record<string, string> = {
  cliente_no_acepto: "El cliente no la aceptó",
  danada_en_entrega: "Se dañó en la entrega",
  error_de_surtido: "Error de surtido",
  sobrante: "Sobró en la obra",
  otro: "Otro",
};
export const RETURN_CONDITION_LABEL: Record<string, string> = { buena: "Buena", danada: "Dañada", pendiente_inspeccion: "Por revisar" };
export type ReturnedLine = { delivery_line_id: string; condition_status: string; sales_returns: { folio: string; reason: string; returned_on: string; notes: string | null } | null };
export const RETURNED_LINE_SELECT = "delivery_line_id, condition_status, sales_returns(folio, reason, returned_on, notes)";
