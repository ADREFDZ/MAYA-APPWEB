"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { aiSettingsSchema, exampleSchema, knowledgeProblems, knowledgeSchema, type AiSettingsInput, type ExampleInput, type KnowledgeInput } from "@/lib/validation/bot-ai";

/**
 * Acciones del asistente de IA. No hay revalidatePath: la pantalla se actualiza sola por el canal
 * en tiempo real `bot:ai` (regla del proyecto) y la respuesta de cada acción ya trae lo necesario.
 */
export type AiResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string; fieldErrors?: Record<string, string[] | undefined> };

const DENIED = "Tu rol no tiene permiso para configurar el asistente.";

async function guard() {
  const user = await getCurrentUser();
  return user.permissions.has("crm.whatsapp.manage") || user.permissions.has("crm.config.manage");
}
const dbError = (code?: string) => (code === "42501" ? DENIED : "No se pudo guardar. Intenta de nuevo.");

export async function saveAiSettings(input: AiSettingsInput): Promise<AiResult> {
  if (!(await guard())) return { ok: false, error: DENIED };
  const parsed = aiSettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los campos.", fieldErrors: parsed.error.flatten().fieldErrors };
  const supabase = await createClient();
  const { error } = await supabase.from("bot_ai_settings").update({ ...parsed.data, updated_at: new Date().toISOString() }).eq("id", 1);
  return error ? { ok: false, error: dbError(error.code) } : { ok: true };
}

export async function saveKnowledge(input: KnowledgeInput): Promise<AiResult<{ id: string }>> {
  if (!(await guard())) return { ok: false, error: DENIED };
  const parsed = knowledgeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los campos.", fieldErrors: parsed.error.flatten().fieldErrors };
  const problem = knowledgeProblems(parsed.data);
  if (problem) return { ok: false, error: problem };
  const { id, ...row } = parsed.data;
  const supabase = await createClient();
  if (id) {
    const { error } = await supabase.from("bot_knowledge").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id);
    return error ? { ok: false, error: dbError(error.code) } : { ok: true, data: { id } };
  }
  const { data: last } = await supabase.from("bot_knowledge").select("position").order("position", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await supabase.from("bot_knowledge").insert({ ...row, position: (last?.position ?? 0) + 1 }).select("id").single();
  return error ? { ok: false, error: dbError(error.code) } : { ok: true, data: { id: data.id } };
}

export async function deleteKnowledge(id: string): Promise<AiResult> {
  if (!(await guard())) return { ok: false, error: DENIED };
  const supabase = await createClient();
  const { error } = await supabase.from("bot_knowledge").delete().eq("id", id);
  return error ? { ok: false, error: dbError(error.code) } : { ok: true };
}

export async function saveExample(input: ExampleInput): Promise<AiResult<{ id: string }>> {
  if (!(await guard())) return { ok: false, error: DENIED };
  const parsed = exampleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los campos.", fieldErrors: parsed.error.flatten().fieldErrors };
  const { id, ...row } = parsed.data;
  const supabase = await createClient();
  if (id) {
    const { error } = await supabase.from("bot_examples").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id);
    return error ? { ok: false, error: dbError(error.code) } : { ok: true, data: { id } };
  }
  const { data: last } = await supabase.from("bot_examples").select("position").order("position", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await supabase.from("bot_examples").insert({ ...row, position: (last?.position ?? 0) + 1 }).select("id").single();
  return error ? { ok: false, error: dbError(error.code) } : { ok: true, data: { id: data.id } };
}

export async function deleteExample(id: string): Promise<AiResult> {
  if (!(await guard())) return { ok: false, error: DENIED };
  const supabase = await createClient();
  const { error } = await supabase.from("bot_examples").delete().eq("id", id);
  return error ? { ok: false, error: dbError(error.code) } : { ok: true };
}

// ---------------------------------------------------------------------------
// Catálogos en PDF (ADR-047). El archivo se sube desde el navegador al bucket privado `bot-catalogos`
// (RLS: crm.whatsapp.manage / crm.config.manage); aquí se guarda su ficha.
// ---------------------------------------------------------------------------
const catalogSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(2, "Escribe el nombre del catálogo").max(80),
  description: z.string().trim().max(300).default(""),
  storage_path: z.string().regex(/^catalogos\/[a-z0-9-]+\.pdf$/, "Archivo inválido"),
  file_name: z.string().regex(/^[A-Za-z0-9._ ()-]{1,120}\.pdf$/, "Nombre de archivo inválido"),
  file_size: z.number().int().min(1).max(52_428_800, "Máximo 50 MB").nullable(),
  is_active: z.boolean(),
});
export type CatalogInput = z.input<typeof catalogSchema>;

export async function saveCatalog(input: CatalogInput): Promise<AiResult<{ id: string }>> {
  if (!(await guard())) return { ok: false, error: DENIED };
  const parsed = catalogSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los campos." };
  const { id, ...row } = parsed.data;
  const supabase = await createClient();
  if (id) {
    // Al cambiar el archivo se olvida el id de WhatsApp para que se vuelva a subir.
    const { data: prev } = await supabase.from("bot_catalogs").select("storage_path").eq("id", id).maybeSingle();
    const patch = prev?.storage_path === row.storage_path ? row : { ...row, wa_media_id: null, wa_media_at: null };
    const { error } = await supabase.from("bot_catalogs").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
    if (!error && prev && prev.storage_path !== row.storage_path) await supabase.storage.from("bot-catalogos").remove([prev.storage_path]);
    return error ? { ok: false, error: dbError(error.code) } : { ok: true, data: { id } };
  }
  const { data: last } = await supabase.from("bot_catalogs").select("position").order("position", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await supabase.from("bot_catalogs").insert({ ...row, position: (last?.position ?? 0) + 1 }).select("id").single();
  return error ? { ok: false, error: dbError(error.code) } : { ok: true, data: { id: data.id } };
}

export async function deleteCatalog(id: string): Promise<AiResult> {
  if (!(await guard())) return { ok: false, error: DENIED };
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data: row } = await supabase.from("bot_catalogs").select("storage_path").eq("id", id).maybeSingle();
  const { error } = await supabase.from("bot_catalogs").delete().eq("id", id);
  if (!error && row) await supabase.storage.from("bot-catalogos").remove([row.storage_path]);
  return error ? { ok: false, error: dbError(error.code) } : { ok: true };
}

/** Preguntas sin respuesta: se resuelven creando una ficha de conocimiento o se descartan. */
export async function setGapStatus(ids: string[], status: "resuelto" | "descartado" | "nuevo", knowledgeId?: string): Promise<AiResult> {
  if (!(await guard())) return { ok: false, error: DENIED };
  if (!ids.length || ids.length > 200 || !ids.every((x) => z.string().uuid().safeParse(x).success)) return { ok: false, error: "Datos inválidos." };
  if (knowledgeId && !z.string().uuid().safeParse(knowledgeId).success) return { ok: false, error: "Datos inválidos." };
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { error } = await supabase
    .from("bot_gaps")
    .update({ status, knowledge_id: knowledgeId ?? null, resolved_at: status === "nuevo" ? null : new Date().toISOString(), resolved_by: status === "nuevo" ? null : user.id })
    .in("id", ids);
  return error ? { ok: false, error: dbError(error.code) } : { ok: true };
}

// ---------------------------------------------------------------------------
// Simulador y pruebas: llaman a la Edge Function `whatsapp-agent` con la sesión de la persona.
// ---------------------------------------------------------------------------
export type SimTurn = { role: "cliente" | "asistente"; text: string };
export type SimEvent = { type: "datos" | "prospecto" | "proveedor" | "ayuda" | "asesor" | "catalogo" | "alerta"; data?: Record<string, string>; summary?: string; reason?: string; code?: string; kind?: string; tags?: string[] };
export type SimResponse = {
  reply: string;
  state: { data: Record<string, string>; outcome?: "prospecto" | "proveedor" | "ayuda" | "asesor"; summary?: string; reason?: string; catalogs_sent?: string[] };
  events: SimEvent[];
  usage: { input: number; output: number };
  model: string;
  /** Señales de seguridad: manipulación detectada, respuesta bloqueada… */
  flags: string[];
  blocked?: boolean;
  skippedModel?: boolean;
};
export type TestResponse = {
  ok: boolean;
  problems: string[];
  reply: string;
  outcome: string | null;
  data: Record<string, string>;
  transcript: SimTurn[];
  usage: { input: number; output: number };
};

async function invokeAgent<T>(body: Record<string, unknown>): Promise<AiResult<T>> {
  if (!(await guard())) return { ok: false, error: DENIED };
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke("whatsapp-agent", { body });
  if (error) {
    // El cuerpo del error trae un mensaje en español preparado por la función.
    const ctx = (error as { context?: Response }).context;
    let message = "No se pudo contactar al asistente. Intenta de nuevo.";
    try {
      const j = ctx ? await ctx.json() : null;
      if (j?.error) message = j.error;
    } catch {
      // se queda el mensaje general
    }
    return { ok: false, error: message };
  }
  return { ok: true, data: data as T };
}

export async function simulate(history: SimTurn[], state: SimResponse["state"] | null): Promise<AiResult<SimResponse>> {
  return invokeAgent<SimResponse>({ mode: "simulador", history: history.slice(-40), state });
}

export async function runTest(exampleId: string): Promise<AiResult<TestResponse>> {
  return invokeAgent<TestResponse>({ mode: "prueba", example_id: exampleId });
}
