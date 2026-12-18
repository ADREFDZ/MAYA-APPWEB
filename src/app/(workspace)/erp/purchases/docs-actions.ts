"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/erp/inventory";
import type { ActionResult } from "./actions";

/** Documentos del embarque: registrar, abrir, leer con IA, aplicar lo leído. Reglas y permisos en la base (erp_sipl_doc_*). */

const uuid = z.uuid();
const bad = { ok: false as const, error: "Datos inválidos." };
const code = z.preprocess((v) => (v === "" ? null : v ?? null), z.string().regex(/^[a-z][a-z0-9_]{1,40}$/).nullable());
const note = z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(300).nullable());

const addSchema = z.object({
  sipl_id: uuid,
  doc_type_code: code,
  path: z.string().min(40).max(300),
  file_name: z.string().trim().min(1).max(200),
  mime: z.string().min(3).max(120),
  size_bytes: z.number().int().positive().max(26_214_400),
  notes: note,
});

/** Registra un archivo que el navegador ya subió al bucket privado «embarques». */
export async function registerSiplDoc(values: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = addSchema.safeParse(values);
  if (!parsed.success) return bad;
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_sipl_doc_add", {
    p_sipl: v.sipl_id, p_type: v.doc_type_code ?? "", p_path: v.path, p_name: v.file_name, p_mime: v.mime, p_size: v.size_bytes, p_notes: v.notes ?? "",
  });
  if (error || !data) {
    // Que el archivo no quede suelto (la política solo deja borrar lo que no está registrado).
    await supabase.storage.from("embarques").remove([v.path]);
    return { ok: false, error: friendlyDbError(error, "No se pudo guardar el documento.") };
  }
  return { ok: true, data: { id: data as string } };
}

export async function updateSiplDoc(id: string, docType: string | null, notes: string | null): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || !code.safeParse(docType).success || !note.safeParse(notes).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_sipl_doc_update", { p_doc: id, p_type: docType ?? "", p_notes: notes ?? "" });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cambiar el documento.") };
  return { ok: true };
}

export async function removeSiplDoc(id: string, reason: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || reason.length > 200) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_sipl_doc_remove", { p_doc: id, p_reason: reason });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo quitar el documento.") };
  return { ok: true };
}

// ---------------------------------------------------------------- documentos de la OC
const poAddSchema = addSchema.omit({ sipl_id: true }).extend({ po_id: uuid });

/** Registra un archivo de la OC que el navegador ya subió a «embarques» (ruta oc/<oc>/). */
export async function registerPoDoc(values: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = poAddSchema.safeParse(values);
  if (!parsed.success) return bad;
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_po_doc_add", {
    p_po: v.po_id, p_type: v.doc_type_code ?? "", p_path: v.path, p_name: v.file_name, p_mime: v.mime, p_size: v.size_bytes, p_notes: v.notes ?? "",
  });
  if (error || !data) {
    await supabase.storage.from("embarques").remove([v.path]);
    return { ok: false, error: friendlyDbError(error, "No se pudo guardar el documento.") };
  }
  return { ok: true, data: { id: data as string } };
}

export async function updatePoDoc(id: string, docType: string | null, notes: string | null): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || !code.safeParse(docType).success || !note.safeParse(notes).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_po_doc_update", { p_doc: id, p_type: docType ?? "", p_notes: notes ?? "" });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cambiar el documento.") };
  return { ok: true };
}

export async function removePoDoc(id: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_po_doc_remove", { p_doc: id, p_reason: "" });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo quitar el documento.") };
  return { ok: true };
}

export async function poDocUrl(id: string, download = false): Promise<ActionResult<{ url: string }>> {
  if (!uuid.safeParse(id).success) return bad;
  const supabase = await createClient();
  const { data: doc } = await supabase.from("po_documents").select("path, file_name").eq("id", id).maybeSingle();
  if (!doc) return { ok: false, error: "No tienes acceso a este documento." };
  const { data } = await supabase.storage.from("embarques").createSignedUrl(doc.path, 120, download ? { download: doc.file_name } : undefined);
  if (!data?.signedUrl) return { ok: false, error: "No se pudo abrir el archivo." };
  return { ok: true, data: { url: data.signedUrl } };
}

/** Enlace temporal (2 min). La política del bucket revisa que la persona pueda ver ese documento. */
export async function siplDocUrl(id: string, download = false): Promise<ActionResult<{ url: string }>> {
  if (!uuid.safeParse(id).success) return bad;
  const supabase = await createClient();
  const { data: doc } = await supabase.from("sipl_documents").select("path, file_name").eq("id", id).maybeSingle();
  if (!doc) return { ok: false, error: "No tienes acceso a este documento." };
  const { data } = await supabase.storage.from("embarques").createSignedUrl(doc.path, 120, download ? { download: doc.file_name } : undefined);
  if (!data?.signedUrl) return { ok: false, error: "No se pudo abrir el archivo." };
  return { ok: true, data: { url: data.signedUrl } };
}

/** Lectura con IA (función `leer-documento`). Si falla, el documento queda «no se pudo leer» con el motivo. */
export async function readSiplDoc(id: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.functions.invoke("leer-documento", { body: { doc_id: id } });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    let message = "No se pudo leer el documento. Captura los datos a mano o intenta de nuevo.";
    try {
      const j = ctx ? await ctx.json() : null;
      if (j?.error) message = j.error;
    } catch {
      // mensaje general
    }
    return { ok: false, error: message };
  }
  return { ok: true };
}

const KEYS = [
  "invoice_number", "invoice_date", "bl_number", "bl_date", "vessel", "voyage", "port_loading", "port_discharge", "container_number",
  "gross_weight_kg", "shipment_terms", "eta", "arrived_on", "pedimento_number", "customs_cleared_on", "pedimento_exchange_rate", "transit_status",
] as const;

/** Aplica a la SIPL los datos elegidos. Los valores los toma la base de lo leído, no del navegador. */
export async function applySiplDoc(id: string, keys: string[]): Promise<ActionResult<{ applied: number }>> {
  const parsed = z.array(z.enum(KEYS)).max(KEYS.length).safeParse(keys);
  if (!uuid.safeParse(id).success || !parsed.success) return bad;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_sipl_doc_apply", { p_doc: id, p_keys: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron aplicar los datos.") };
  return { ok: true, data: { applied: Number(data ?? 0) } };
}

export async function dismissSiplDoc(id: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_sipl_doc_dismiss", { p_doc: id });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo descartar.") };
  return { ok: true };
}

const typesSchema = z.object({
  types: z
    .array(
      z.object({
        code,
        name: z.string().trim().min(2, "Cada documento necesita nombre").max(80),
        required: z.boolean(),
        has_prices: z.boolean(),
        stage: z.enum(["antes", "recibir"]),
        ai_read: z.boolean(),
        is_active: z.boolean(),
        scope: z.enum(["oc", "sipl"]),
      }),
    )
    .max(60),
  settings: z.object({
    ai_enabled: z.boolean(),
    daily_budget_usd: z.coerce.number().min(0, "Tope inválido").max(500, "Tope máximo: US$500"),
    po_close_reminder_days: z.coerce.number().int("Días sin decimales").min(1, "Mínimo 1 día").max(120, "Máximo 120 días"),
  }),
});

/** Configuración → Compras: documentos de la OC y del embarque, lectura con IA y aviso de OC sin cerrar. */
export async function saveDocumentTypes(values: unknown): Promise<ActionResult> {
  const parsed = typesSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la lista." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_document_types_save", { p: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar.") };
  return { ok: true };
}

const slabNum = (max: number) => z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive().max(max).nullable());
const packingSchema = z
  .array(
    z.object({
      line_id: uuid,
      slabs: z
        .array(
          z.object({
            block: note, bundle: note, supplier_ref: note,
            length_cm: slabNum(2000), width_cm: slabNum(2000), thickness_mm: slabNum(500), qty: slabNum(1_000_000),
          }),
        )
        .max(2000),
    }),
  )
  .min(1)
  .max(50);

/** Crea las placas revisadas del packing list leído (misma captura que a mano: serie SIPL-n y código MSI). */
export async function applyPackingList(id: string, lines: unknown): Promise<ActionResult<{ created: number }>> {
  const parsed = packingSchema.safeParse(lines);
  if (!uuid.safeParse(id).success || !parsed.success) return { ok: false, error: "Revisa las placas: hay medidas inválidas." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_sipl_doc_apply_packing", { p_doc: id, p_lines: parsed.data });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudieron crear las placas.") };
  return { ok: true, data: { created: Number(data ?? 0) } };
}

// ------------------------------------------------------------------ conciliación de la importación
const conceptKey = z.string().regex(/^[a-z0-9_]{2,40}$/);

/** Explica una diferencia de la conciliación (texto vacío la quita). Quitar o cambiar una nota deja la SIPL sin conciliar. */
export async function saveReconNote(siplId: string, concept: string, text: string): Promise<ActionResult> {
  const p = z.object({ siplId: uuid, concept: conceptKey, text: z.string().trim().max(500) }).safeParse({ siplId, concept, text });
  if (!p.success || (p.data.text && p.data.text.length < 3)) return { ok: false, error: "Escribe una nota de al menos 3 letras." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_sipl_recon_note", { p_sipl: p.data.siplId, p_concept: p.data.concept, p_note: p.data.text });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la nota.") };
  return { ok: true };
}

/** Marca (o quita) la SIPL como conciliada; la base exige que todo cuadre o esté explicado. */
export async function closeRecon(siplId: string, on: boolean): Promise<ActionResult> {
  if (!uuid.safeParse(siplId).success) return bad;
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_sipl_recon_close", { p_sipl: siplId, p_on: on === true });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo marcar la conciliación.") };
  return { ok: true };
}

/** Configuración → Compras: a cuántos días llega el seguimiento de un reclamo enviado (ADR-124). */
export async function saveClaimSettings(days: number): Promise<ActionResult> {
  if (!Number.isInteger(days) || days < 1 || days > 60) return { ok: false, error: "Seguimiento del reclamo: entre 1 y 60 días." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_claim_settings_save", { p_days: days });
  return error ? { ok: false, error: friendlyDbError(error, "No se pudo guardar.") } : { ok: true };
}
