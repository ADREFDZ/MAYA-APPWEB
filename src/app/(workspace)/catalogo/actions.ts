"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { PRODUCT_COLUMNS } from "./shared";
import { friendlyDbError, priceSchema, productSchema, PRODUCT_TYPES, STOCK_KINDS } from "@/lib/erp/inventory";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string; fields?: Record<string, string> };

export type ProductRow = {
  id: string;
  sku: string;
  name: string;
  aliases: string[];
  product_type: string;
  stock_kind: string;
  unit_code: string;
  category: string | null;
  collection: string | null;
  material: string | null;
  color: string | null;
  finish: string | null;
  origin: string | null;
  thickness_mm: number | null;
  default_length_cm: number | null;
  default_width_cm: number | null;
  weight_kg: number | null;
  sps_supplier_name: string | null;
  reorder_min_qty: number | null;
  source: string;
  notes: string | null;
  is_active: boolean;
  updated_at: string;
};
export type PriceRow = { id: string; product_id: string; price_list: string; currency_code: string; unit_code: string; price: number; is_active: boolean };
export type StockRow = { product_id: string; units_available: number; qty_available: number; units_reserved: number; qty_reserved: number; last_movement_at: string | null };


async function canManage() {
  const user = await getCurrentUser();
  return user.permissions.has("erp.catalog.manage");
}

/** Crea (sin id) o actualiza un producto. Solo quien administra el catálogo; la base de datos lo vuelve a validar. */
export async function saveProduct(id: string | null, values: Record<string, unknown>): Promise<ActionResult<ProductRow>> {
  if (!(await canManage())) return { ok: false, error: "No tienes permiso para editar el catálogo." };
  if (id && !z.uuid().safeParse(id).success) return { ok: false, error: "Producto inválido." };
  const parsed = productSchema.safeParse(values);
  if (!parsed.success) {
    const fields = Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]));
    return { ok: false, error: "Revisa los campos marcados.", fields };
  }
  // Los opcionales vacíos se guardan como null (para poder borrarlos al editar).
  const row = Object.fromEntries(
    Object.keys(productSchema.shape).map((k) => [k, (parsed.data as Record<string, unknown>)[k] ?? null]),
  );
  const supabase = await createClient();
  const query = id ? supabase.from("products").update(row).eq("id", id) : supabase.from("products").insert(row);
  const { data, error } = await query.select(PRODUCT_COLUMNS).single();
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo guardar el producto.") };
  return { ok: true, data: data as ProductRow };
}

/** Precio de lista por moneda (uno por moneda en la lista «lista»). */
export async function savePrice(productId: string, values: Record<string, unknown>): Promise<ActionResult<PriceRow>> {
  if (!(await canManage())) return { ok: false, error: "No tienes permiso para editar precios." };
  if (!z.uuid().safeParse(productId).success) return { ok: false, error: "Producto inválido." };
  const parsed = priceSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Precio inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("product_prices")
    .upsert({ product_id: productId, price_list: "lista", ...parsed.data, is_active: true }, { onConflict: "product_id,price_list,currency_code" })
    .select("id, product_id, price_list, currency_code, unit_code, price, is_active")
    .single();
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo guardar el precio.") };
  return { ok: true, data: data as PriceRow };
}

/** Quitar un precio = desactivarlo (queda en el historial de auditoría). */
export async function deactivatePrice(priceId: string): Promise<ActionResult> {
  if (!(await canManage())) return { ok: false, error: "No tienes permiso para editar precios." };
  if (!z.uuid().safeParse(priceId).success) return { ok: false, error: "Precio inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("product_prices").update({ is_active: false }).eq("id", priceId).select("id");
  if (error || !data?.length) return { ok: false, error: friendlyDbError(error, "No se pudo quitar el precio.") };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Importación desde SPS (ADR-031): la pantalla lee el archivo y arma la vista previa; aquí se vuelve a validar
// cada fila y la base de datos actualiza por SKU, así que importar dos veces no duplica nada.
// ---------------------------------------------------------------------------
const optText = (max: number) => z.string().trim().max(max).nullable();
const optNum = z.number().positive().max(1_000_000).nullable();
const importRow = z.object({
  sku: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(200),
  aliases: z.array(z.string().trim().min(1).max(200)).max(10),
  product_type: z.enum(PRODUCT_TYPES),
  stock_kind: z.enum(STOCK_KINDS),
  unit_code: z.enum(["M2", "PZA"]),
  category: optText(80),
  material: optText(120),
  collection: optText(80),
  finish: optText(60),
  origin: optText(80),
  thickness_mm: optNum,
  default_length_cm: optNum,
  default_width_cm: optNum,
  color: optText(80),
  sps_supplier_name: optText(200),
  reorder_min_qty: optNum,
  notes: optText(2000),
});
const importPayload = z.object({
  fileName: z.string().trim().max(200),
  report: z.enum(["lista", "completo"]),
  rows: z.array(importRow).min(1, "El archivo no trae productos.").max(5000, "Se pueden importar hasta 5,000 productos a la vez."),
});

export type ImportResult = { import_id: string; inserted: number; updated: number; unchanged: number };

export async function importSpsCatalog(payload: unknown): Promise<ActionResult<ImportResult>> {
  if (!(await canManage())) return { ok: false, error: "No tienes permiso para importar el catálogo." };
  const parsed = importPayload.safeParse(payload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const row = typeof issue?.path[1] === "number" ? ` (producto ${issue.path[1] + 1}, ${String(issue.path[2] ?? "")})` : "";
    return { ok: false, error: `El archivo tiene datos que no se pueden importar${row}.` };
  }
  const skus = new Set(parsed.data.rows.map((r) => r.sku));
  if (skus.size !== parsed.data.rows.length) return { ok: false, error: "Hay SKU repetidos en el archivo." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_import_products", {
    p_file_name: parsed.data.fileName,
    p_report: parsed.data.report,
    p_rows: parsed.data.rows,
  });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo importar el catálogo.") };
  return { ok: true, data: data as ImportResult };
}
