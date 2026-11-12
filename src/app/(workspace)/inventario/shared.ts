/** Columnas y tipos de inventario usados por páginas del servidor y vistas del navegador. */
import type { MovementKind, StockStatus } from "@/lib/erp/inventory";

export type StockRow = {
  id: string;
  serial: string;
  barcode: string | null;
  product_id: string;
  warehouse_id: string;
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
  warehouse_code: string;
  location_code: string | null;
  qty_on_hand: number;
  supplier_ref: string | null;
};

export const STOCK_SELECT =
  "id, serial, barcode, product_id, warehouse_id, location_id, block, bundle, length_cm, width_cm, area_m2, status, supplier_id, received_on, notes, created_at, updated_at, sku, product_name, product_type, material, finish, thickness_mm, unit_code, warehouse_code, location_code, qty_on_hand, supplier_ref";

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
