"use server";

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
// Simulador y pruebas: llaman a la Edge Function `whatsapp-agent` con la sesión de la persona.
// ---------------------------------------------------------------------------
export type SimTurn = { role: "cliente" | "asistente"; text: string };
export type SimEvent = { type: "datos" | "prospecto" | "proveedor" | "ayuda"; data?: Record<string, string>; summary?: string; reason?: string };
export type SimResponse = {
  reply: string;
  state: { data: Record<string, string>; outcome?: "prospecto" | "proveedor" | "ayuda"; summary?: string; reason?: string };
  events: SimEvent[];
  usage: { input: number; output: number };
  model: string;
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
