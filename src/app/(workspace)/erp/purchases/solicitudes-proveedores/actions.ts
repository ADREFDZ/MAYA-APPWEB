"use server";

import { createClient } from "@/lib/supabase/server";
import { AREA_STATUS, type AreaStatus } from "./shared";

/** Compras marca el seguimiento de un proveedor (ADR-080). La base revisa el permiso. */
export async function setSupplierRequestStatus(id: string, status: AreaStatus): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^[0-9a-f-]{36}$/.test(id) || !(AREA_STATUS as readonly string[]).includes(status)) return { ok: false, error: "Solicitud no válida." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_supplier_request_status", { p_id: id, p_status: status });
  if (!error) return { ok: true };
  return { ok: false, error: error.code === "42501" ? "No tienes permiso para dar seguimiento a proveedores." : "No se pudo guardar. Intenta de nuevo." };
}

export type SupplierRequestEdit = { display_name: string; location: string; summary: string; data: Record<string, string> };

/** Compras corrige los datos de un proveedor. La base revisa permiso, tamaños y claves. */
export async function updateSupplierRequest(id: string, v: SupplierRequestEdit): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return { ok: false, error: "Solicitud no válida." };
  const entries = Object.entries(v.data ?? {});
  if (
    entries.length > 20 ||
    entries.some(([k, val]) => !/^[a-z][a-z0-9_]{0,39}$/.test(k) || typeof val !== "string" || val.length > 300) ||
    (v.display_name ?? "").length > 200 ||
    (v.location ?? "").length > 200 ||
    (v.summary ?? "").length > 2000
  )
    return { ok: false, error: "Revisa los datos: cada dato admite hasta 300 caracteres." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_supplier_request_update", {
    p_id: id,
    p_display_name: v.display_name ?? "",
    p_location: v.location ?? "",
    p_summary: v.summary ?? "",
    p_data: Object.fromEntries(entries),
  });
  if (!error) return { ok: true };
  return { ok: false, error: error.code === "42501" ? "No tienes permiso para editar proveedores." : "No se pudo guardar. Intenta de nuevo." };
}

/** Borra la solicitud para siempre (queda en la bitácora de auditoría; el chat no se toca). */
export async function deleteSupplierRequest(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return { ok: false, error: "Solicitud no válida." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_supplier_request_delete", { p_id: id });
  if (!error) return { ok: true };
  return { ok: false, error: error.code === "42501" ? "No tienes permiso para borrar proveedores." : "No se pudo borrar. Intenta de nuevo." };
}
