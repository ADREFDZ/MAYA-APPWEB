"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/erp/inventory";

/** Reclamos al proveedor (ADR-124). Reglas y permisos en la base (erp_claim_*). */

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const uuid = z.uuid();
const lineSchema = z.object({ stock_unit_id: z.uuid(), reason: z.enum(["falta", "danada_devuelve", "danada_queda"]) });
const notes = z.preprocess((v) => (typeof v === "string" ? v.trim() : ""), z.string().max(2000));

export type ClaimCandidate = { stock_unit_id: string; serial: string; product_name: string | null; sku: string | null; result: "falta" | "danada"; qty: number; unit_code: string; notes: string | null; in_claim: string | null };

/** Placas que Almacén marcó faltantes o dañadas en la SIPL (para «Crear reclamo»). */
export async function loadClaimCandidates(siplId: string): Promise<Result<ClaimCandidate[]>> {
  if (!uuid.safeParse(siplId).success) return { ok: false, error: "SIPL inválida." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_claim_candidates", { p_sipl: siplId });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron cargar las placas.") };
  return { ok: true, data: ((data ?? []) as ClaimCandidate[]).map((c) => ({ ...c, qty: Number(c.qty) })) };
}

const createSchema = z.object({ request: z.enum(["nota_credito", "reposicion"]), notes, lines: z.array(lineSchema).min(1, "Elige al menos una placa.").max(500) });

export async function createClaim(siplId: string, values: z.input<typeof createSchema>): Promise<Result<{ id: string }>> {
  const p = createSchema.safeParse(values);
  if (!uuid.safeParse(siplId).success || !p.success) return { ok: false, error: p.success ? "SIPL inválida." : (p.error.issues[0]?.message ?? "Revisa el reclamo.") };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_claim_create", { p_sipl: siplId, p: p.data });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo crear el reclamo.") };
  return { ok: true, data: { id: data as string } };
}

const updateSchema = z.object({ request: z.enum(["nota_credito", "reposicion"]).optional(), notes: notes.optional(), lines: z.array(lineSchema).min(1, "Deja al menos una placa.").max(500).optional() });

export async function updateClaim(id: string, values: z.input<typeof updateSchema>): Promise<Result> {
  const p = updateSchema.safeParse(values);
  if (!uuid.safeParse(id).success || !p.success) return { ok: false, error: p.success ? "Reclamo inválido." : (p.error.issues[0]?.message ?? "Revisa el reclamo.") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_claim_update", { p_id: id, p: p.data });
  return error ? { ok: false, error: friendlyDbError(error, "No se pudo guardar.") } : { ok: true };
}

async function run(fn: string, args: Record<string, unknown>, fallback: string): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, args);
  return error ? { ok: false, error: friendlyDbError(error, fallback) } : { ok: true };
}

export async function markClaimSent(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Reclamo inválido." };
  return run("erp_claim_mark_sent", { p_id: id }, "No se pudo marcar como enviado.");
}

const respondSchema = z.object({
  outcome: z.enum(["aceptado", "reposicion", "rechazado"], { message: "Elige qué respondió el proveedor." }),
  supplier_ref: z.preprocess((v) => (typeof v === "string" ? v.trim() : ""), z.string().max(80)),
  note: z.preprocess((v) => (typeof v === "string" ? v.trim() : ""), z.string().max(1000)),
  accepted_lines: z.array(z.uuid()).max(500),
});

export async function respondClaim(id: string, values: z.input<typeof respondSchema>): Promise<Result> {
  const p = respondSchema.safeParse(values);
  if (!uuid.safeParse(id).success || !p.success) return { ok: false, error: p.success ? "Reclamo inválido." : (p.error.issues[0]?.message ?? "Revisa la respuesta.") };
  if (p.data.outcome === "rechazado" && !p.data.note) return { ok: false, error: "Escribe el motivo del rechazo." };
  if (p.data.outcome === "aceptado" && !p.data.accepted_lines.length) return { ok: false, error: "Marca las placas que aceptó." };
  return run("erp_claim_respond", { p_id: id, p: p.data }, "No se pudo registrar la respuesta.");
}

export async function markClaimReplaced(id: string, siplId: string): Promise<Result> {
  if (!uuid.safeParse(id).success || !uuid.safeParse(siplId).success) return { ok: false, error: "Elige la SIPL donde llegó la reposición." };
  return run("erp_claim_mark_replaced", { p_id: id, p_sipl: siplId }, "No se pudo registrar la reposición.");
}

export async function cancelClaim(id: string, reason: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Reclamo inválido." };
  if (!reason.trim()) return { ok: false, error: "Escribe el motivo." };
  return run("erp_claim_cancel", { p_id: id, p_reason: reason.trim().slice(0, 500) }, "No se pudo cancelar.");
}

export async function addClaimFile(id: string, kind: "evidencia" | "respuesta", path: string, name: string, mime: string, size: number): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Reclamo inválido." };
  return run("erp_claim_file_add", { p_id: id, p_kind: kind, p_path: path, p_name: name.slice(0, 200), p_mime: mime, p_size: size }, "No se pudo guardar el archivo.");
}

export async function removeClaimFile(fileId: string): Promise<Result> {
  if (!uuid.safeParse(fileId).success) return { ok: false, error: "Archivo inválido." };
  return run("erp_claim_file_remove", { p_file: fileId }, "No se pudo quitar el archivo.");
}

/** Enlace temporal para ver o descargar un archivo del reclamo. */
export async function claimFileUrl(fileId: string, download: boolean): Promise<Result<{ url: string }>> {
  if (!uuid.safeParse(fileId).success) return { ok: false, error: "Archivo inválido." };
  const supabase = await createClient();
  const { data: f } = await supabase.from("supplier_claim_files").select("path, file_name").eq("id", fileId).is("removed_at", null).maybeSingle();
  if (!f) return { ok: false, error: "El archivo no existe." };
  const { data } = await supabase.storage.from("embarques").createSignedUrl(f.path, 120, download ? { download: f.file_name } : undefined);
  return data?.signedUrl ? { ok: true, data: { url: data.signedUrl } } : { ok: false, error: "No se pudo abrir el archivo." };
}

/** SIPL del mismo proveedor (para elegir dónde llegó la reposición). */
export async function listReplacementSipls(supplierId: string, exclude: string): Promise<{ id: string; folio: string; container: string | null }[]> {
  if (!uuid.safeParse(supplierId).success) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("supplier_invoices").select("id, folio, container_number").eq("supplier_id", supplierId).neq("status", "cancelada").neq("id", exclude).order("created_at", { ascending: false }).limit(100);
  return ((data ?? []) as { id: string; folio: string; container_number: string | null }[]).map((s) => ({ id: s.id, folio: s.folio, container: s.container_number }));
}
