"use server";

import { createClient } from "@/lib/supabase/server";
import { DUP_FIELDS, type DupKind } from "./shared";

export type DupResult = { ok: true; moved: number; notMoved: number } | { ok: false; error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KINDS: DupKind[] = ["cuenta", "contacto", "lead"];

function friendly(e: { code?: string; message?: string }): string {
  if (e.code === "42501") return "Solo gerencia, dirección y admin pueden unir duplicados.";
  if (e.code === "22023" || e.code === "P0002") return e.message ?? "Datos no válidos.";
  return "No se pudo completar. Intenta de nuevo.";
}

/** Une los repetidos en el principal, uno por uno (cada unión es una operación completa en la base). */
export async function mergeDuplicates(kind: DupKind, keepId: string, dupIds: string[], values: Record<string, string | null>): Promise<DupResult> {
  if (!KINDS.includes(kind) || !UUID.test(keepId) || !dupIds.length || dupIds.length > 19 || dupIds.some((d) => !UUID.test(d) || d === keepId)) {
    return { ok: false, error: "Elige el registro principal y al menos un repetido." };
  }
  const allowed = new Set(DUP_FIELDS[kind].filter((f) => f.choose).map((f) => f.key));
  const clean = Object.fromEntries(Object.entries(values ?? {}).filter(([k, v]) => allowed.has(k) && (v === null || (typeof v === "string" && v.length <= 300))));
  const supabase = await createClient();
  let moved = 0;
  let notMoved = 0;
  for (const [i, dup] of dupIds.entries()) {
    // Los datos elegidos se aplican en la primera unión; las demás solo mueven lo relacionado.
    const { data, error } = await supabase.rpc("crm_merge_records", { p_kind: kind, p_keep: keepId, p_dup: dup, p_values: i === 0 ? clean : {} });
    if (error) return { ok: false, error: friendly(error) };
    moved += Number((data as { moved?: number })?.moved ?? 0);
    notMoved += Number((data as { not_moved?: number })?.not_moved ?? 0);
  }
  return { ok: true, moved, notMoved };
}

export async function ignoreDuplicates(kind: DupKind, ids: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!KINDS.includes(kind) || ids.length < 2 || ids.length > 20 || ids.some((d) => !UUID.test(d))) return { ok: false, error: "Datos no válidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("crm_duplicate_ignore", { p_kind: kind, p_ids: ids });
  return error ? { ok: false, error: friendly(error) } : { ok: true };
}
