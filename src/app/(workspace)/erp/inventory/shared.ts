/** Columnas y tipos de inventario usados por páginas del servidor y vistas del navegador. */
import type { ConditionStatus, LogisticsStatus, MovementKind, StockStatus } from "@/lib/erp/inventory";

export type StockRow = {
  id: string;
  serial: string;
  barcode: string | null;
  product_id: string;
  warehouse_id: string | null;
  location_id: string | null;
  block: string | null;
  bundle: string | null;
  length_cm: number | null;
  width_cm: number | null;
  area_m2: number | null;
  status: StockStatus;
  supplier_id: string | null;
  received_on: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  sku: string;
  product_name: string;
  product_type: string;
  material: string | null;
  finish: string | null;
  thickness_mm: number | null;
  unit_code: string;
  warehouse_code: string | null;
  location_code: string | null;
  qty_on_hand: number;
  supplier_ref: string | null;
  logistics_status: LogisticsStatus;
  condition_status: ConditionStatus;
  is_remnant: boolean;
  supplier_barcode: string | null;
  pl_length_cm: number | null;
  pl_width_cm: number | null;
  pl_qty: number | null;
  rec_length_cm: number | null;
  rec_width_cm: number | null;
  rec_qty: number | null;
  hold_id: string | null;
  hold_customer: string | null;
  hold_by: string | null;
  held_at: string | null;
  alloc_order_id: string | null;
  alloc_order_folio?: string | null;
  alloc_order_status?: string | null;
  alloc_hold_until?: string | null;
};

export const STOCK_SELECT =
  "id, serial, barcode, product_id, warehouse_id, location_id, block, bundle, length_cm, width_cm, area_m2, status, supplier_id, received_on, notes, created_at, updated_at, sku, product_name, product_type, material, finish, thickness_mm, unit_code, warehouse_code, location_code, qty_on_hand, supplier_ref, logistics_status, condition_status, is_remnant, supplier_barcode, pl_length_cm, pl_width_cm, pl_qty, rec_length_cm, rec_width_cm, rec_qty, hold_id, hold_customer, hold_by, held_at, alloc_order_id, alloc_order_folio, alloc_order_status, alloc_hold_until";

export type MovementRow = {
  id: string;
  occurred_at: string;
  kind: MovementKind;
  stock_unit_id: string;
  qty: number;
  unit_code: string;
  reference: string | null;
  notes: string | null;
  created_by: string | null;
  stock_units?: { serial: string } | null;
  products?: { sku: string; name: string } | null;
  loc?: { code: string } | null;
  from_loc?: { code: string } | null;
};

/** Movimientos con sus nombres (placa, producto y ubicaciones). */
export const MOVEMENT_SELECT =
  "id, occurred_at, kind, stock_unit_id, qty, unit_code, reference, notes, created_by, stock_units(serial), products(sku, name), loc:warehouse_locations!inventory_movements_location_id_fkey(code), from_loc:warehouse_locations!inventory_movements_from_location_id_fkey(code)";

/** Datos del catálogo que la búsqueda por material necesita y la vista de placas no trae. */
export type ProductInfo = {
  id: string;
  stock_kind: string;
  category: string | null;
  origin: string | null;
  color: string | null;
  collection: string | null;
  aliases: string[] | null;
  image_path?: string | null;
};

/** Permisos de la persona para las acciones de la ficha de placa. */
export type StockPerms = { userId: string; hold: boolean; releaseAny: boolean; adjust: boolean; approve: boolean };

export type AdjustmentRow = {
  id: string;
  folio: string;
  stock_unit_id: string;
  qty_delta: number;
  qty_before: number;
  unit_code: string;
  write_off: boolean;
  reason_code: string;
  notes: string | null;
  status: "pendiente" | "aprobado" | "rechazado" | "cancelado";
  requested_by: string;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_notes: string | null;
  stock_units?: { serial: string; products?: { sku: string; name: string } | null } | null;
  inventory_adjust_reasons?: { name: string } | null;
};
export const ADJUSTMENT_SELECT =
  "id, folio, stock_unit_id, qty_delta, qty_before, unit_code, write_off, reason_code, notes, status, requested_by, requested_at, decided_by, decided_at, decision_notes, stock_units(serial, products(sku, name)), inventory_adjust_reasons(name)";

export type HoldRow = {
  id: string;
  stock_unit_id: string;
  held_by: string;
  customer_name: string;
  project: string | null;
  notes: string | null;
  status: "activo" | "liberado";
  created_at: string;
  released_at: string | null;
  released_by: string | null;
  release_reason: string | null;
  stock_units?: { serial: string; block: string | null; bundle: string | null; area_m2?: number | null; products?: { sku: string; name: string; unit_code: string } | null } | null;
};
export const HOLD_SELECT =
  "id, stock_unit_id, held_by, customer_name, project, notes, status, created_at, released_at, released_by, release_reason, stock_units(serial, block, bundle, area_m2, products(sku, name, unit_code))";

/** Placas asignadas a pedidos (pestaña «En pedido» de Apartados, UX-3). */
export const ORDER_SLAB_SELECT = "id, serial, product_name, sku, unit_code, qty_on_hand, block, alloc_order_id, alloc_order_folio, alloc_order_status, alloc_hold_until";
export type OrderSlab = {
  id: string;
  serial: string;
  product_name: string;
  sku: string;
  unit_code: string;
  qty_on_hand: number;
  block: string | null;
  alloc_order_id: string | null;
  alloc_order_folio: string | null;
  alloc_order_status: string | null;
  alloc_hold_until: string | null;
};
