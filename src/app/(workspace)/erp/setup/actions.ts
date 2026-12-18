"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { catalogByTable, rowSchema } from "@/lib/erp/catalogs";

export type ErpResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const STATUSES = ["pendiente", "construccion", "pruebas", "listo"] as const;

async function canManageErp() {
  const user = await getCurrentUser();
  return user.permissions.has("erp.config.manage") || user.permissions.has("admin.config.manage");
}

// ---------------------------------------------------------------------------
// Avance del ERP
// ---------------------------------------------------------------------------
export async function setModuleStatus(code: string, status: string): Promise<ErpResult> {
  if (!(await canManageErp())) return { ok: false, error: "Solo quien administra el ERP puede cambiar el avance." };
  const parsed = z.object({ code: z.string().min(1).max(40), status: z.enum(STATUSES) }).safeParse({ code, status });
  if (!parsed.success) return { ok: false, error: "Estado inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("erp_modules")
    .update({ status: parsed.data.status, updated_at: new Date().toISOString() })
    .eq("code", parsed.data.code)
    .select("code");
  if (error || !data?.length) return { ok: false, error: "No se pudo guardar el estado." };
  return { ok: true };
}

export async function setItemDone(id: string, done: boolean): Promise<ErpResult> {
  if (!(await canManageErp())) return { ok: false, error: "Solo quien administra el ERP puede marcar tareas." };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Tarea inválida." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("erp_module_items").update({ done, updated_at: new Date().toISOString() }).eq("id", id).select("id");
  if (error || !data?.length) return { ok: false, error: "No se pudo guardar la tarea." };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Catálogos
// ---------------------------------------------------------------------------
function friendly(error: { code?: string; message?: string }): string {
  if (error.code === "23505") return "Ya existe un registro con ese código.";
  if (error.code === "42501" || error.message?.includes("row-level security")) return "No tienes permiso para cambiar este catálogo.";
  if (error.code === "23514") return "Algún valor está fuera de lo permitido.";
  if (error.code === "23503") return "El registro relacionado no existe.";
  return "No se pudo guardar. Intenta de nuevo.";
}

/**
 * Crea o actualiza una fila de un catálogo. `key` trae la llave de la fila al editar; sin `key` se crea.
 * Solo se aceptan las columnas definidas en el catálogo (lo demás se rechaza).
 */
export async function saveCatalogRow(
  table: string,
  values: Record<string, unknown>,
  key?: Record<string, string>,
): Promise<ErpResult<Record<string, unknown>>> {
  const def = catalogByTable(table);
  if (!def) return { ok: false, error: "Catálogo inválido." };
  const user = await getCurrentUser();
  if (!def.editors.some((p) => user.permissions.has(p))) return { ok: false, error: "No tienes permiso para cambiar este catálogo." };
  const mode = key ? "update" : "create";
  if (mode === "create" && !def.canCreate) return { ok: false, error: "En este catálogo no se agregan filas." };

  const supabase = await createClient();
  // Opciones válidas de listas que vienen de otras tablas
  const selectOptions: Record<string, string[]> = {};
  if (def.columns.some((c) => c.key === "branch_id")) {
    const { data } = await supabase.from("branches").select("id");
    selectOptions.branch_id = (data ?? []).map((b) => b.id as string);
  }
  if (def.columns.some((c) => c.key === "warehouse_id")) {
    const { data } = await supabase.from("warehouses").select("id");
    selectOptions.warehouse_id = (data ?? []).map((w) => w.id as string);
  }
  if (def.columns.some((c) => c.key === "currency_code")) {
    const { data } = await supabase.from("currencies").select("code").neq("code", "MXN");
    selectOptions.currency_code = (data ?? []).map((c) => c.code as string);
  }

  if (def.columns.some((c) => c.key === "account_code")) {
    const { data } = await supabase.from("acc_accounts").select("code").eq("accepts_entries", true).eq("is_active", true);
    selectOptions.account_code = (data ?? []).map((a) => a.code as string);
  }

  const parsed = rowSchema(def, mode, selectOptions).safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  const row: Record<string, unknown> = { ...parsed.data };
  if (def.columns.some((c) => c.key === "updated_at") || ["warehouses", "warehouse_locations", "payment_terms", "tax_rates", "document_series", "inventory_adjust_reasons", "exchange_rates"].includes(table)) {
    row.updated_at = new Date().toISOString();
  }

  if (mode === "create") {
    const { data, error } = await supabase
      .from(table)
      .insert({ ...(def.defaults ?? {}), ...row })
      .select("*")
      .single();
    if (error) return { ok: false, error: friendly(error) };
    return { ok: true, data: data as Record<string, unknown> };
  }

  // Solo se permite editar por la llave del catálogo
  const keyEntries = Object.entries(key ?? {});
  if (keyEntries.length !== def.key.length || keyEntries.some(([k, v]) => !def.key.includes(k) || typeof v !== "string" || !v)) {
    return { ok: false, error: "Registro inválido." };
  }
  let q = supabase.from(table).update(row);
  for (const [k, v] of keyEntries) q = q.eq(k, v);
  const { data, error } = await q.select("*");
  if (error) return { ok: false, error: friendly(error) };
  if (!data?.length) return { ok: false, error: "No tienes permiso para cambiar este registro." };
  return { ok: true, data: data[0] as Record<string, unknown> };
}

// ---------------------------------------------------------------------------
// Reglas de recepción (I-3, ADR-072)
// ---------------------------------------------------------------------------
export async function saveReceivingRules(values: unknown): Promise<ErpResult> {
  if (!(await canManageErp())) return { ok: false, error: "Solo quien administra el ERP cambia estas reglas." };
  const parsed = z
    .object({
      sample_per_block: z.coerce.number().int().min(0, "Mínimo 0").max(50, "Máximo 50"),
      measure_wins: z.enum(["real", "packing_list"]),
      damaged_to: z.enum(["danada", "pendiente_inspeccion"]),
    })
    .safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa las reglas." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_inventory_settings_save", { p: parsed.data });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Documentos impresos y cuentas bancarias (ADR-075)
// ---------------------------------------------------------------------------
const optText = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(max).nullable());

export async function saveDocumentSettings(values: unknown): Promise<ErpResult> {
  if (!(await canManageErp())) return { ok: false, error: "Solo quien administra el ERP cambia los documentos impresos." };
  const parsed = z
    .object({
      branch_id: z.uuid().nullable(),
      rfc: z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() || null : null), z.string().regex(/^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/, "RFC inválido").nullable()),
      quote_terms: optText(8000),
      order_terms: optText(8000),
    })
    .safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  const supabase = await createClient();
  const { data: s } = await supabase.from("sales_settings").select("id").limit(1).maybeSingle();
  if (!s) return { ok: false, error: "No hay configuración de ventas." };
  const r1 = await supabase.from("sales_settings").update({ quote_terms: parsed.data.quote_terms, order_terms: parsed.data.order_terms }).eq("id", (s as { id: string }).id);
  if (r1.error) return { ok: false, error: r1.error.message };
  if (parsed.data.branch_id) {
    const r2 = await supabase.from("branches").update({ rfc: parsed.data.rfc }).eq("id", parsed.data.branch_id);
    if (r2.error) return { ok: false, error: r2.error.message };
  }
  return { ok: true };
}

/** Aviso de material disponible: días sin costo, tarifa de almacenaje y texto del aviso. */
export async function saveStorageSettings(values: unknown): Promise<ErpResult> {
  if (!(await canManageErp())) return { ok: false, error: "Solo quien administra el ERP cambia el almacenaje." };
  const parsed = z
    .object({
      storage_free_days: z.coerce.number().int("Días enteros").min(0).max(365),
      storage_fee: z.preprocess((v) => (v === "" || v === null || v === undefined ? null : v), z.coerce.number().min(0, "La tarifa no puede ser negativa").max(100000).nullable()),
      storage_notice_text: z.string().trim().min(20, "Escribe el texto del aviso").max(2000),
    })
    .safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  if (!parsed.data.storage_notice_text.includes("{vence}")) return { ok: false, error: "El texto debe incluir {vence} (la fecha límite sin costo)." };
  const supabase = await createClient();
  const { error } = await supabase.from("sales_settings").update(parsed.data).eq("id", true);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Márgenes para el precio (ADR-116): mínimos por origen, lista sugerida y comisión. Llegan como fracción (0.3). */
export async function savePriceSettings(values: unknown): Promise<ErpResult> {
  if (!(await canManageErp())) return { ok: false, error: "Solo quien administra el ERP cambia los márgenes." };
  const m = (label: string) => z.coerce.number({ message: `Escribe ${label}` }).min(0, `${label} no puede ser negativo`).max(0.95, `${label} debe ser menor a 95%`);
  const parsed = z
    .object({
      min_margin_imported: m("el margen mínimo de importado"),
      min_margin_national: m("el margen mínimo de nacional"),
      list_margin: m("el margen de lista"),
      commission_pct: z.coerce.number({ message: "Escribe la comisión" }).min(0, "La comisión no puede ser negativa").max(1, "La comisión va de 0% a 100%"),
    })
    .safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los márgenes." };
  if (parsed.data.list_margin < Math.max(parsed.data.min_margin_imported, parsed.data.min_margin_national)) {
    return { ok: false, error: "El margen de lista no puede ser menor que los mínimos." };
  }
  const supabase = await createClient();
  const { error } = await supabase.from("sales_settings").update(parsed.data).eq("id", true);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

const bankSchema = z.object({
  bank_name: z.string().trim().min(2, "Escribe el banco").max(80),
  currency_code: z.enum(["MXN", "USD", "EUR"]),
  account_number: optText(30),
  clabe: z.preprocess((v) => (typeof v === "string" ? v.replace(/\s/g, "") || null : null), z.string().regex(/^[0-9]{18}$/, "La CLABE lleva 18 dígitos").nullable()),
  ledger_account: optText(30),
  show_on_documents: z.boolean(),
  is_active: z.boolean(),
  position: z.coerce.number().int().min(0).max(999),
  notes: optText(500),
  kind: z.enum(["banco", "inversion", "caja"]).default("banco"),
  statement_format: z.preprocess((v) => (v === "" || v == null ? null : v), z.enum(["banbajio", "monex", "actinver"]).nullable()),
}).transform((b) => ({ ...b, statement_format: b.kind === "banco" ? b.statement_format : null }));

export async function saveBankAccount(id: string | null, values: unknown): Promise<ErpResult<{ id: string }>> {
  const parsed = bankSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la cuenta." };
  if (id && !z.uuid().safeParse(id).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const q = id ? supabase.from("bank_accounts").update(parsed.data).eq("id", id).select("id").single() : supabase.from("bank_accounts").insert(parsed.data).select("id").single();
  const { data, error } = await q;
  if (error || !data) return { ok: false, error: error?.code === "42501" ? "Sin permiso para cambiar cuentas bancarias." : (error?.message ?? "No se pudo guardar.") };
  return { ok: true, data: { id: (data as { id: string }).id } };
}

// ---------------------------------------------------------------------------
// Datos fiscales del catálogo (ADR-117)
// ---------------------------------------------------------------------------
const taxRowsSchema = z
  .array(z.object({
    material: z.string().trim().min(2, "Cada renglón necesita su material").max(80),
    sat_product_key: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^[0-9]{8}$/, "La clave SAT lleva 8 dígitos").nullable()),
    sat_description: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : null), z.string().max(120).nullable()),
    tariff_code: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]{2})?$/).nullable()),
    confirmed: z.boolean(),
  }))
  .max(80)
  .refine((rows) => new Set(rows.map((r) => r.material.toLocaleLowerCase("es"))).size === rows.length, "Hay un material repetido.");

export async function saveMaterialTax(values: unknown): Promise<ErpResult> {
  const parsed = taxRowsSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos fiscales." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_material_tax_save", { p: parsed.data });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Llena material (desde el SKU), clave SAT y fracción en los productos que no los tienen. Nunca cambia lo capturado. */
export async function fillMaterialTax(): Promise<ErpResult<{ material: number; sat: number; fraction: number }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_material_tax_fill");
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: data as { material: number; sat: number; fraction: number } };
}

export async function saveUnitSat(values: unknown): Promise<ErpResult> {
  const parsed = z
    .array(z.object({ code: z.string().regex(/^[A-Z0-9]{1,10}$/), sat_unit_key: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^[A-Z0-9]{2,3}$/, "La clave de unidad lleva 2 o 3 letras o números (p. ej. MTK)").nullable()) }))
    .max(50)
    .safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa las claves de unidad." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_unit_sat_save", { p: parsed.data });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
