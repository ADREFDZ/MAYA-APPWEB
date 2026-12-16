import { dateFormat } from "@/lib/i18n/format";
/** Compras (Fase 3, ADR-046): órdenes de compra y Supplier Invoice / Packing List (SIPL) como en SPS. */

/** Quién ve importes de compra (igual que private.can_read_purchase_costs): Almacén no (decisión 30 nov). */
export const PURCHASE_COST_PERMS = ["erp.purchasing.manage", "erp.purchasing.approve", "erp.landed_cost.manage", "finance.costs.read"];
export const canSeePurchaseCosts = (p: Set<string>) => PURCHASE_COST_PERMS.some((x) => p.has(x));

/** Importes que devuelve erp_purchase_costs (los columnas de costo ya no se leen con un SELECT normal). */
export type PurchaseCosts = {
  po: { subtotal: number; tax_total: number; total: number } | null;
  lines: Record<string, { unit_cost: number; line_total: number }>;
  sipls: Record<string, { subtotal: number; total: number }>;
  sipl_lines: Record<string, { unit_cost: number; line_total: number }>;
};
export type PurchaseTotals = { po: Record<string, number>; sipl: Record<string, number> };

/** Quién ve Compras: Compras, quien aprueba o ve costos aterrizados y Almacén (recibe las SIPL). */
export const PURCHASING_PERMS = ["erp.purchasing.read", "erp.purchasing.manage", "erp.purchasing.approve", "erp.landed_cost.manage", "erp.inventory.manage"];

export type PoStatus = "borrador" | "por_autorizar" | "emitida" | "parcial" | "recibida" | "cerrada" | "cancelada";
export type SiplStatus = "capturada" | "recibida" | "cancelada";
export type TransitStatus = "no_enviado" | "listo" | "en_el_mar" | "en_puerto" | "retenido_aduana" | "en_tren" | "en_camino";

export const PO_STATUS_LABEL: Record<PoStatus, string> = {
  borrador: "Borrador",
  por_autorizar: "Por autorizar",
  emitida: "Emitida",
  parcial: "Recibida en parte",
  recibida: "Recibida",
  cerrada: "Cerrada",
  cancelada: "Cancelada",
};
export const PO_STATUS_TONE: Record<PoStatus, "neutral" | "info" | "warning" | "ok" | "danger"> = {
  borrador: "neutral",
  por_autorizar: "warning",
  emitida: "info",
  parcial: "warning",
  recibida: "ok",
  cerrada: "neutral",
  cancelada: "danger",
};
export const SIPL_STATUS_LABEL: Record<SiplStatus, string> = { capturada: "Sin recibir", recibida: "Recibida", cancelada: "Cancelada" };
export const SIPL_STATUS_TONE: Record<SiplStatus, "neutral" | "info" | "warning" | "ok" | "danger"> = { capturada: "warning", recibida: "ok", cancelada: "danger" };

/** Estados del viaje de SPS (SIPL Status). */
export const TRANSIT_LABEL: Record<TransitStatus, string> = {
  no_enviado: "No enviado",
  listo: "Listo para embarcar",
  en_el_mar: "En el mar",
  en_puerto: "En puerto",
  retenido_aduana: "Retenido en aduana",
  en_tren: "En tren",
  en_camino: "En camino (terrestre)",
};
export const TRANSIT_STATUSES = Object.keys(TRANSIT_LABEL) as TransitStatus[];
export const SHIPMENT_METHOD_LABEL: Record<string, string> = { maritimo: "Marítimo", terrestre: "Terrestre", aereo: "Aéreo", ferroviario: "Ferroviario" };
export const INCOTERMS = ["FOB", "CIF", "CFR", "EXW", "FCA", "DAP", "DDP", "otro"] as const;
export const SUPPLIER_KIND_LABEL: Record<string, string> = { mercancia: "Mercancía (inventario)", servicios: "Servicios y gastos" };

export const PO_SELECT =
  "id, folio, status, supplier_id, currency_code, exchange_rate, tax_code, payment_terms_text, purchase_warehouse_id, ship_to_warehouse_id, sales_order_id, supplier_so, requested_ship_date, notes, internal_notes, issued_at, issued_by, closed_at, close_reason, approval_role, approval_requested_at, approval_requested_by, approved_at, approved_by, approval_comment, rejected_at, rejected_by, reject_reason, created_at, created_by, updated_at, accounts(legal_name, trade_name, phone_e164, country), ship_to:warehouses!purchase_orders_ship_to_warehouse_id_fkey(code, name), supplier_invoices(id, folio, status, transit_status, container_number, eta)";

export type PoRow = {
  id: string;
  folio: string;
  status: PoStatus;
  supplier_id: string;
  currency_code: string;
  exchange_rate: number | null;
  tax_code: string;
  payment_terms_text: string | null;
  purchase_warehouse_id: string | null;
  ship_to_warehouse_id: string | null;
  sales_order_id: string | null;
  supplier_so: string | null;
  requested_ship_date: string | null;
  notes: string | null;
  internal_notes: string | null;
  subtotal: number;
  tax_total: number;
  total: number;
  issued_at: string | null;
  issued_by: string | null;
  closed_at: string | null;
  close_reason: string | null;
  approval_role: string | null;
  approval_requested_at: string | null;
  approval_requested_by: string | null;
  approved_at: string | null;
  approved_by: string | null;
  approval_comment: string | null;
  rejected_at: string | null;
  rejected_by: string | null;
  reject_reason: string | null;
  created_at: string;
  created_by: string | null;
  updated_at: string;
  accounts: { legal_name: string; trade_name: string | null; phone_e164: string | null; country: string } | null;
  ship_to: { code: string; name: string } | null;
  supplier_invoices: { id: string; folio: string; status: SiplStatus; transit_status: TransitStatus; container_number: string | null; eta: string | null }[];
};

export const PO_LINE_SELECT = "id, position, line_kind, product_id, description, unit_code, qty, sales_order_line_id, eta, notes, requisition_id, products(sku, name), purchase_requisitions(folio, source, sales_orders(folio))";
export type PoLine = {
  id: string;
  position: number;
  line_kind: "producto" | "cargo";
  product_id: string | null;
  description: string;
  unit_code: string;
  qty: number;
  unit_cost: number;
  line_total: number;
  sales_order_line_id: string | null;
  eta: string | null;
  notes: string | null;
  requisition_id: string | null;
  products: { sku: string; name: string } | null;
  purchase_requisitions: { folio: string; source: ReqSource; sales_orders: { folio: string } | null } | null;
};

// ---------------------------------------------------------------- requisiciones (compras con control)
export type ReqStatus = "por_comprar" | "en_oc" | "cerrada" | "cancelada";
export type ReqSource = "pedido" | "reposicion";
export const REQ_STATUS_LABEL: Record<ReqStatus, string> = { por_comprar: "Por comprar", en_oc: "En OC", cerrada: "Cerrada", cancelada: "Cancelada" };
export const REQ_STATUS_TONE: Record<ReqStatus, "neutral" | "info" | "warning" | "ok" | "danger"> = { por_comprar: "warning", en_oc: "info", cerrada: "ok", cancelada: "neutral" };
export const REQ_SELECT =
  "id, folio, source, status, sales_order_id, sales_order_line_id, product_id, description, unit_code, qty, qty_covered, supplier_id, needed_by, notes, cancel_reason, cancelled_at, created_at, created_by, products(sku, name), accounts(legal_name, trade_name), sales_orders(folio, project_name, accounts(legal_name, trade_name)), purchase_order_lines(qty, purchase_orders(id, folio, status))";
export type ReqRow = {
  id: string;
  folio: string;
  source: ReqSource;
  status: ReqStatus;
  sales_order_id: string | null;
  sales_order_line_id: string | null;
  product_id: string | null;
  description: string;
  unit_code: string;
  qty: number;
  qty_covered: number;
  supplier_id: string | null;
  needed_by: string | null;
  notes: string | null;
  cancel_reason: string | null;
  cancelled_at: string | null;
  created_at: string;
  created_by: string | null;
  products: { sku: string; name: string } | null;
  accounts: { legal_name: string; trade_name: string | null } | null;
  sales_orders: { folio: string; project_name: string | null; accounts: { legal_name: string; trade_name: string | null } | null } | null;
  purchase_order_lines: { qty: number; purchase_orders: { id: string; folio: string; status: PoStatus } | null }[];
};
/** Lo que falta por pedir de una requisición. */
export const reqPending = (r: Pick<ReqRow, "qty" | "qty_covered" | "status">) =>
  r.status === "por_comprar" ? Math.max(0, Math.round((Number(r.qty) - Number(r.qty_covered)) * 10000) / 10000) : 0;

/** Rangos de autorización de OC (Configuración → Compras). */
export type ApprovalRule = { min_mxn: number; approver_role: string | null };
/** Quién autoriza un total en pesos con los rangos dados (igual que private.erp_po_approver). null = no necesita. */
export function approverFor(rules: ApprovalRule[], totalMxn: number): string | null {
  const hit = rules.filter((r) => Number(r.min_mxn) <= totalMxn).sort((a, b) => Number(b.min_mxn) - Number(a.min_mxn))[0];
  return hit ? hit.approver_role : "gerencia_ventas";
}

export const SIPL_SELECT =
  "id, folio, po_id, supplier_id, status, transit_status, invoice_number, invoice_date, bl_date, due_date, eta, payment_terms_text, shipment_method, shipment_terms, container_number, freight_forwarder, currency_code, exchange_rate, warehouse_id, notes, internal_notes, received_on, received_at, received_by, cancel_reason, created_at, created_by, updated_at, accounts(legal_name, trade_name), purchase_orders(folio, supplier_so), warehouses(code, name)";

export type SiplRow = {
  id: string;
  folio: string;
  po_id: string;
  supplier_id: string;
  status: SiplStatus;
  transit_status: TransitStatus;
  invoice_number: string | null;
  invoice_date: string | null;
  bl_date: string | null;
  due_date: string | null;
  eta: string | null;
  payment_terms_text: string | null;
  shipment_method: string | null;
  shipment_terms: string | null;
  container_number: string | null;
  freight_forwarder: string | null;
  currency_code: string;
  exchange_rate: number | null;
  warehouse_id: string | null;
  subtotal: number;
  total: number;
  notes: string | null;
  internal_notes: string | null;
  received_on: string | null;
  received_at: string | null;
  received_by: string | null;
  cancel_reason: string | null;
  created_at: string;
  created_by: string | null;
  updated_at: string;
  accounts: { legal_name: string; trade_name: string | null } | null;
  purchase_orders: { folio: string; supplier_so: string | null } | null;
  warehouses: { code: string; name: string } | null;
};

export const SIPL_LINE_SELECT = "id, sipl_id, po_line_id, position, line_kind, product_id, description, unit_code, billed_qty, products(sku, name, unit_code)";
export type SiplLine = {
  id: string;
  sipl_id: string;
  po_line_id: string | null;
  position: number;
  line_kind: "producto" | "cargo";
  product_id: string | null;
  description: string;
  unit_code: string;
  billed_qty: number;
  unit_cost: number;
  line_total: number;
  products: { sku: string; name: string; unit_code: string } | null;
};

export const SIPL_SLAB_SELECT =
  "id, serial, barcode, block, bundle, supplier_ref, supplier_barcode, logistics_status, condition_status, length_cm, width_cm, supplier_invoice_line_id, received_on, stock_unit_measures(stage, length_cm, width_cm, thickness_mm, qty)";
export type SiplSlab = {
  id: string;
  serial: string;
  barcode: string | null;
  block: string | null;
  bundle: string | null;
  supplier_ref: string | null;
  supplier_barcode: string | null;
  logistics_status: "en_transito" | "recibida";
  condition_status: string;
  length_cm: number | null;
  width_cm: number | null;
  supplier_invoice_line_id: string;
  received_on: string | null;
  stock_unit_measures: { stage: "packing_list" | "recibida"; length_cm: number | null; width_cm: number | null; thickness_mm: number | null; qty: number | null }[];
};

export const SUPPLIER_SELECT =
  "id, code, legal_name, trade_name, kind, rfc, country, preferred_currency, email, phone_e164, website, supplier_kind, supplier_terms_text, lead_time_days, notes, is_active, is_customer, created_at";
export type SupplierRow = {
  id: string;
  code: string;
  legal_name: string;
  trade_name: string | null;
  kind: "empresa" | "persona";
  rfc: string | null;
  country: string;
  preferred_currency: string;
  email: string | null;
  phone_e164: string | null;
  website: string | null;
  supplier_kind: "mercancia" | "servicios" | null;
  supplier_terms_text: string | null;
  lead_time_days: number | null;
  notes: string;
  is_active: boolean;
  is_customer: boolean;
  created_at: string;
};

export const supplierName = (a: { legal_name: string; trade_name: string | null } | null | undefined) => (a ? a.trade_name || a.legal_name : "—");

const dateFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" });
export const fmtDate = (d: string | null | undefined) => (d ? dateFmt.format(new Date(d.length === 10 ? `${d}T12:00:00` : d)) : "—");
export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
export const ageDays = (d: string) => Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000));

/** Medida de una etapa (packing list o recibida) de una placa. */
export const measureOf = (s: SiplSlab, stage: "packing_list" | "recibida") => s.stock_unit_measures.find((m) => m.stage === stage) ?? null;

// ---------------------------------------------------------------- facturas de gasto (Bills / Freight Bills de SPS, ADR-050)
export const BILL_PERMS = ["erp.landed_cost.manage", "erp.purchasing.manage", "finance.payables.manage"];
export const BILL_READ_PERMS = [...PURCHASE_COST_PERMS, "finance.payables.manage", "finance.read"];
export const canManageBills = (p: Set<string>) => BILL_PERMS.some((x) => p.has(x));

export const BILL_SELECT =
  "id, folio, bill_kind, vendor_id, warehouse_id, invoice_number, invoice_date, due_date, payment_terms_code, tax_code, currency_code, exchange_rate, sipl_id, sales_order_id, alloc_by_tariff, hold_payment, hold_reason, printed_notes, internal_notes, subtotal, tax_total, total, status, cancelled_at, cancelled_by, cancel_reason, created_at, created_by, updated_at, accounts(legal_name, trade_name), supplier_invoices(folio, invoice_number, invoice_date, bl_date, container_number, accounts(legal_name, trade_name)), sales_orders(folio), warehouses(code)";
export type BillRow = {
  id: string; folio: string; bill_kind: "flete" | "gasto"; vendor_id: string; warehouse_id: string | null; invoice_number: string | null;
  invoice_date: string; due_date: string | null; payment_terms_code: string | null; tax_code: string | null; currency_code: string; exchange_rate: number;
  sipl_id: string | null; sales_order_id: string | null; alloc_by_tariff: number; hold_payment: boolean; hold_reason: string | null;
  printed_notes: string | null; internal_notes: string | null; subtotal: number; tax_total: number; total: number; status: "abierta" | "cancelada";
  cancelled_at: string | null; cancelled_by: string | null; cancel_reason: string | null; created_at: string; created_by: string | null; updated_at: string;
  accounts: { legal_name: string; trade_name: string | null } | null;
  supplier_invoices: { folio: string; invoice_number: string | null; invoice_date: string | null; bl_date: string | null; container_number: string | null; accounts: { legal_name: string; trade_name: string | null } | null } | null;
  sales_orders: { folio: string } | null;
  warehouses: { code: string } | null;
};
export const BILL_LINE_SELECT = "id, bill_id, position, account_name, service, description, qty, unit_code, unit_price, line_total, taxable, expense_type_code";
export type BillLine = { id: string; bill_id: string; position: number; account_name: string | null; service: string | null; description: string | null; qty: number; unit_code: string | null; unit_price: number; line_total: number; taxable: boolean; expense_type_code: string | null };

/** Reparto del costo aterrizado de una SIPL (pestaña «Fletes y gastos», como SPS). Importes en MXN. */
export type LandedData = {
  status: string;
  bills: { id: string; folio: string; invoice_number: string | null; invoice_date: string; vendor: string; currency_code: string; by_qty: number; by_tariff: number; extended: number }[];
  other_charges: number;
  lines: { line_id: string; description: string; unit_code: string; billed_qty: number; unit_cost: number; received_qty: number; fob_ext: number; net_unit: number | null; by_qty: number; by_tariff: number; freight: number; unit_freight: number | null; unit_landed: number | null; landed_ext: number }[];
};

/** Roles que pueden autorizar OC (tienen erp.purchasing.approve). Dirección además autoriza cualquiera. */
export const APPROVER_ROLE_LABEL: Record<string, string> = {
  gerencia_ventas: "Gerencia de ventas",
  direccion: "Dirección",
  finanzas: "Finanzas",
  operaciones: "Operaciones",
};
export const approverName = (code: string | null) => (code ? (APPROVER_ROLE_LABEL[code] ?? code) : "—");

/** Tipos de gasto de importación (Configuración → Compras). allocation: por m² recibido o por valor (arancel). */
export type ExpenseType = { code: string; name: string; at_cost: boolean; allocation: "m2" | "valor" | null; is_active: boolean };
export const ALLOCATION_LABEL = { m2: "Por m² recibido", valor: "Por valor (arancel)" } as const;
