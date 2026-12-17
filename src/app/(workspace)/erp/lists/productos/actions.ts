"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { PRODUCT_COLUMNS } from "./shared";
import { friendlyDbError, priceSchema, productSchema, PRODUCT_TYPES, STOCK_KINDS } from "@/lib/erp/inventory";
import { imageFiles, isOriginalPath } from "@/lib/erp/product-image";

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
  legacy_sku: string | null;
  sku_material: string | null;
  sku_origin: string | null;
  sku_supplier: string | null;
  sku_finish: string | null;
  sku_format: string | null;
  sku_generated: boolean;
  image_path: string | null;
  tariff_code: string | null;
  sat_product_key: string | null;
};
export type SkuCode = { kind: "material" | "origen" | "proveedor" | "acabado" | "formato"; code: string; name: string };
export type PriceRow = { id: string; product_id: string; price_list: string; currency_code: string; unit_code: string; price: number; is_active: boolean };
export type StockRow = { product_id: string; units_available: number; qty_available: number; units_reserved: number; qty_reserved: number; units_transit: number; qty_transit: number; last_movement_at: string | null };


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
  // SKU (ADR-037): un producto nuevo siempre sale del generador (la base de datos pone el consecutivo);
  // uno existente conserva su SKU y sus 5 partes: aquí no se cambian.
  if (id) {
    for (const k of ["sku", "sku_material", "sku_origin", "sku_supplier", "sku_finish", "sku_format"]) delete row[k];
  } else {
    row.sku = "";
  }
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

/**
 * Foto del producto ya subida a «product-images» (original + copias, ADR-076): se guarda su ruta en la ficha
 * y se borran los archivos de la foto anterior.
 */
export async function setProductImage(id: string, path: string): Promise<ActionResult> {
  if (!(await canManage())) return { ok: false, error: "No tienes permiso para editar el catálogo." };
  if (!z.uuid().safeParse(id).success || !isOriginalPath(id, path)) return { ok: false, error: "Foto inválida." };
  const supabase = await createClient();
  const { data: before } = await supabase.from("products").select("image_path").eq("id", id).maybeSingle();
  const { error } = await supabase.from("products").update({ image_path: path }).eq("id", id);
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la foto.") };
  const old = before?.image_path as string | null | undefined;
  // Limpieza de la foto anterior: si falla, la ficha ya quedó con la nueva y solo sobra espacio.
  if (old && old !== path && isOriginalPath(id, old)) await supabase.storage.from("product-images").remove(imageFiles(old));
  return { ok: true };
}

/**
 * Importa la lista de precios de SPS (Lists → Price List → Excel): precio «Retail» en MXN por SKU.
 * Solo toca productos que existen; un precio 0 o vacío no se importa. Importar dos veces no duplica nada.
 */
export async function importPriceList(rows: { sku: string; price: number }[]): Promise<ActionResult<{ saved: number; missing: string[] }>> {
  if (!(await canManage())) return { ok: false, error: "No tienes permiso para editar precios." };
  const parsed = z.array(z.object({ sku: z.string().trim().min(1).max(60), price: z.number().positive().max(100_000_000) })).max(5000).safeParse(rows);
  if (!parsed.success) return { ok: false, error: "El archivo trae datos inválidos." };
  const supabase = await createClient();
  const skus = [...new Set(parsed.data.map((r) => r.sku))];
  const found = new Map<string, { id: string; unit_code: string }>();
  for (let i = 0; i < skus.length; i += 300) {
    const { data } = await supabase.from("products").select("id, sku, unit_code").in("sku", skus.slice(i, i + 300));
    for (const p of data ?? []) found.set(p.sku as string, { id: p.id as string, unit_code: p.unit_code as string });
  }
  const upserts = parsed.data.filter((r) => found.has(r.sku)).map((r) => ({
    product_id: found.get(r.sku)!.id,
    price_list: "lista",
    currency_code: "MXN",
    unit_code: found.get(r.sku)!.unit_code,
    price: Math.round(r.price * 10000) / 10000,
    is_active: true,
  }));
  if (upserts.length) {
    const { error } = await supabase.from("product_prices").upsert(upserts, { onConflict: "product_id,price_list,currency_code" });
    if (error) return { ok: false, error: friendlyDbError(error, "No se pudo importar la lista de precios.") };
  }
  return { ok: true, data: { saved: upserts.length, missing: parsed.data.filter((r) => !found.has(r.sku)).map((r) => r.sku) } };
}

// ---------------------------------------------------------------------------
// Precios por cliente (Customer Price List de SPS, ADR-039)
// ---------------------------------------------------------------------------
const customerPriceSchema = z.object({
  account_id: z.uuid("Elige el cliente"),
  product_id: z.uuid("Elige el producto"),
  currency_code: z.string().regex(/^[A-Z]{3}$/),
  unit_code: z.string().regex(/^[A-Z0-9]{1,10}$/),
  price: z.coerce.number().min(0, "El precio no puede ser negativo").max(100_000_000),
  valid_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha de inicio inválida"),
  valid_to: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()),
  notes: z.preprocess((v) => (v === "" ? null : v), z.string().trim().max(500).nullable()),
});

export async function saveCustomerPrice(id: string | null, values: Record<string, unknown>): Promise<ActionResult<{ id: string }>> {
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.catalog.manage") && !user.permissions.has("erp.discounts.approve")) return { ok: false, error: "No tienes permiso para dar precios especiales." };
  if (id && !z.uuid().safeParse(id).success) return { ok: false, error: "Precio inválido." };
  const parsed = customerPriceSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  if (parsed.data.valid_to && parsed.data.valid_to < parsed.data.valid_from) return { ok: false, error: "El vencimiento es antes del inicio." };
  const supabase = await createClient();
  const { data, error } = id
    ? await supabase.from("customer_prices").update(parsed.data).eq("id", id).select("id").maybeSingle()
    : await supabase.from("customer_prices").insert(parsed.data).select("id").single();
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo guardar el precio especial.") };
  return { ok: true, data: { id: data.id as string } };
}

export async function deactivateCustomerPrice(id: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.catalog.manage") && !user.permissions.has("erp.discounts.approve")) return { ok: false, error: "No tienes permiso." };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Precio inválido." };
  const supabase = await createClient();
  const { error } = await supabase.from("customer_prices").update({ is_active: false }).eq("id", id);
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo quitar.") };
  return { ok: true };
}
