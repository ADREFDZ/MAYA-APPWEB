"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { friendlyDbError } from "@/lib/erp/inventory";

export type StockImportResult = { import_id: string; inserted: number; updated: number; unchanged: number; skipped: number };
type Result = { ok: true; data: StockImportResult } | { ok: false; error: string };

const optText = (max: number) => z.string().trim().max(max).nullable();
const money = z.number().min(0).max(1_000_000_000).nullable();
const row = z.object({
  serial: z.string().trim().min(1).max(60),
  sku: z.string().trim().min(1).max(60),
  block: optText(60),
  bundle: optText(60),
  supplier_ref: optText(60),
  barcode: optText(80),
  received_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  qty: z.number().positive().max(1_000_000),
  unit_code: z.enum(["M2", "PZA"]),
  fob_value: money,
  landed_value: money,
});
const payload = z.object({
  fileName: z.string().trim().max(200),
  rows: z.array(row).min(1, "El archivo no trae placas.").max(10000, "Se pueden importar hasta 10,000 placas a la vez."),
});

/** Importa placas de SPS por serie (ADR-032). La base de datos registra altas y ajustes en la bitácora. */
export async function importSpsStock(input: unknown): Promise<Result> {
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.inventory.manage")) return { ok: false, error: "No tienes permiso para importar inventario." };
  const parsed = payload.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const at = typeof issue?.path[1] === "number" ? ` (placa ${issue.path[1] + 1}, ${String(issue.path[2] ?? "")})` : "";
    return { ok: false, error: `El archivo tiene datos que no se pueden importar${at}.` };
  }
  if (new Set(parsed.data.rows.map((r) => r.serial)).size !== parsed.data.rows.length) return { ok: false, error: "Hay series repetidas en el archivo." };

  // Solo quien ve costos los manda; la base de datos también lo revisa.
  const rows = user.permissions.has("finance.costs.read") ? parsed.data.rows : parsed.data.rows.map((r) => ({ ...r, fob_value: null, landed_value: null }));
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_import_stock_units", { p_file_name: parsed.data.fileName, p_rows: rows });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo importar el inventario.") };
  return { ok: true, data: data as StockImportResult };
}
