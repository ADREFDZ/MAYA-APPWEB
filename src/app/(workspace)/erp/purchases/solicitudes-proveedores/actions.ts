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
