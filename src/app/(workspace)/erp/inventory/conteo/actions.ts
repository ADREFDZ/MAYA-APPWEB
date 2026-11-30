"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { friendlyDbError } from "@/lib/erp/inventory";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
export type ScanResult = { result: "encontrada" | "no_esperada" | "desconocida" | "repetida"; code: string; serial?: string; product?: string; status?: string };

const COUNTERS = ["erp.inventory.manage", "erp.inventory.adjust"];
async function can(perms: string[]) {
  const user = await getCurrentUser();
  return perms.some((p) => user.permissions.has(p));
}
const uuid = z.uuid();

export async function startCount(warehouseId: string, productId: string | null, notes: string): Promise<ActionResult<{ id: string }>> {
  if (!(await can(COUNTERS))) return { ok: false, error: "Abrir un conteo es de Almacén." };
  if (!uuid.safeParse(warehouseId).success || (productId && !uuid.safeParse(productId).success)) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_count_start", { p_warehouse: warehouseId, p_product: productId, p_notes: notes.slice(0, 1000) || null });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo abrir el conteo.") };
  return { ok: true, data: { id: data as string } };
}

export async function scanCode(countId: string, code: string, locationId: string | null): Promise<ActionResult<ScanResult>> {
  if (!(await can(COUNTERS))) return { ok: false, error: "Escanear es de Almacén." };
  const clean = code.trim().slice(0, 80);
  if (!uuid.safeParse(countId).success || !clean || (locationId && !uuid.safeParse(locationId).success)) return { ok: false, error: "Código inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_count_scan", { p_count: countId, p_code: clean, p_location: locationId });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo registrar.") };
  return { ok: true, data: data as ScanResult };
}

export async function removeScan(scanId: string): Promise<ActionResult> {
  if (!(await can(COUNTERS))) return { ok: false, error: "Escanear es de Almacén." };
  if (!uuid.safeParse(scanId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_count_unscan", { p_scan: scanId });
  if (error) return { ok: false, error: friendlyDbError(error) };
  return { ok: true };
}

export async function closeCount(countId: string, propose: boolean, notes: string): Promise<ActionResult<{ proposed: number; skipped: number }>> {
  if (!(await can(["erp.inventory.adjust", "erp.inventory.approve"]))) return { ok: false, error: "Cerrar el conteo es de quien propone o aprueba ajustes." };
  if (!uuid.safeParse(countId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_count_close", { p_count: countId, p_propose_adjustments: propose, p_notes: notes.slice(0, 1000) || null });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cerrar.") };
  return { ok: true, data: data as { proposed: number; skipped: number } };
}

export async function cancelCount(countId: string): Promise<ActionResult> {
  if (!(await can(COUNTERS))) return { ok: false, error: "Cancelar el conteo es de Almacén." };
  if (!uuid.safeParse(countId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_count_cancel", { p_count: countId });
  if (error) return { ok: false, error: friendlyDbError(error) };
  return { ok: true };
}
