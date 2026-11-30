/**
 * Edge Function `whatsapp-agent` — corre el asistente de IA desde la app (simulador y pruebas).
 *
 * POST { mode: "simulador", history: ChatTurn[], state?: AgentState }
 * POST { mode: "prueba", example_id: string }
 *
 * Seguridad: exige el JWT de la persona (verify_jwt = true) y que pueda leer `bot_ai_settings`
 * (RLS: crm.whatsapp.manage o crm.config.manage). No escribe conversaciones ni solicitudes:
 * solo registra el consumo en `bot_ai_runs` y el resultado de la prueba en `bot_examples`.
 * La llave de Claude vive en el secreto ANTHROPIC_API_KEY (nunca en el repositorio).
 */
import { type SupabaseClient, createClient } from "npm:@supabase/supabase-js@2";
import { type AgentSettings, type AgentState, type CallClaude, type ChatTurn, type Expectations, type KnowledgeItem, checkExpectations, runAgent } from "./agent.ts";
import { AgentError, claudeClient } from "./claude.ts";
import { type AgentContext } from "./agent.ts";
import { type AiConfig, type CatalogRow, catalogOptions, toAgentContext } from "./context.ts";
import { costUsd } from "./guard.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

async function loadContext(userClient: SupabaseClient) {
  const [{ data: settings }, { data: kb }, { data: cats }] = await Promise.all([
    userClient.from("bot_ai_settings").select("*").eq("id", 1).maybeSingle(),
    userClient.from("bot_knowledge").select("category, title, content, questions, keywords").eq("is_active", true).order("position"),
    userClient.from("bot_catalogs").select("id, title, description, file_name").eq("is_active", true).order("position"),
  ]);
  if (!settings) throw new AgentError("No tienes permiso para usar el asistente.", "sin_permiso", 403);
  const cfg = settings as unknown as AiConfig;
  // El simulador usa los mismos límites y catálogos que WhatsApp en vivo (los catálogos no se envían de verdad).
  const context: AgentContext = toAgentContext(cfg, catalogOptions((cats ?? []) as CatalogRow[]).options, null);
  return { settings: cfg as AgentSettings, knowledge: (kb ?? []) as KnowledgeItem[], context, cfg };
}

/** Corre una prueba guardada: la conversación del ejemplo hasta el último mensaje de la persona. */
async function runExample(exampleId: string, settings: AgentSettings, knowledge: KnowledgeItem[], call: CallClaude, context: AgentContext) {
  const { data: ex } = await admin.from("bot_examples").select("id, messages, expectations").eq("id", exampleId).maybeSingle();
  if (!ex) throw new AgentError("No se encontró la prueba.", "sin_prueba", 404);
  const msgs = (ex.messages as { role: "cliente" | "asistente"; text: string }[]) ?? [];
  const lastClient = msgs.map((m) => m.role).lastIndexOf("cliente");
  if (lastClient < 0) throw new AgentError("La prueba no tiene mensajes de la persona.", "prueba_vacia");
  // Se repite la conversación turno a turno para que los datos guardados se acumulen como en la vida real.
  let state: AgentState = { data: {} };
  const history: ChatTurn[] = [];
  let last = null as Awaited<ReturnType<typeof runAgent>> | null;
  const usage = { input: 0, output: 0 };
  const flags = new Set<string>();
  let blocked = false;
  for (let i = 0; i <= lastClient; i++) {
    const m = msgs[i];
    if (m.role === "asistente") continue;
    history.push({ role: "cliente", text: m.text });
    last = await runAgent({ settings, knowledge, history: [...history], state, call, context });
    usage.input += last.usage.input;
    usage.output += last.usage.output;
    state = last.state;
    last.flags.forEach((f) => flags.add(f));
    blocked ||= !!last.blocked;
    history.push({ role: "asistente", text: last.reply });
    if (state.outcome) break;
  }
  const check = checkExpectations(last!, (ex.expectations ?? {}) as Expectations);
  const result = { ok: check.ok, problems: check.problems, reply: last!.reply, outcome: state.outcome ?? null, data: state.data, transcript: history };
  await admin.from("bot_examples").update({ last_result: result, last_run_at: new Date().toISOString() }).eq("id", exampleId);
  return { ...result, usage, model: last!.model, events: last!.events, flags: [...flags], blocked };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  const started = Date.now();
  const auth = req.headers.get("Authorization") ?? "";
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  let mode = "simulador";
  let userId: string | null = null;
  try {
    const { data: u } = await userClient.auth.getUser();
    if (!u.user) throw new AgentError("Sesión inválida.", "sin_sesion", 401);
    userId = u.user.id;
    const body = await req.json().catch(() => ({}));
    mode = body.mode === "prueba" ? "prueba" : "simulador";

    const { settings, knowledge, context, cfg } = await loadContext(userClient);
    const price = (u: { input: number; output: number }) => costUsd(u.input, u.output, Number(cfg.price_input_per_mtok ?? 3), Number(cfg.price_output_per_mtok ?? 15));
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new AgentError("Falta la llave de Claude. Guárdala como secreto ANTHROPIC_API_KEY en Supabase (Edge Functions → Secrets).", "sin_llave", 503);
    const call = claudeClient(apiKey);

    if (mode === "prueba") {
      const out = await runExample(String(body.example_id ?? ""), settings, knowledge, call, context);
      await logRun({ mode, userId, model: out.model, usage: out.usage, latency: Date.now() - started, tools: out.events.map((e) => e.type), flags: out.flags, blocked: !!out.blocked, cost: price(out.usage), outcome: out.outcome });
      return json(out);
    }

    const history = (Array.isArray(body.history) ? body.history : []).slice(-40).map((t: ChatTurn) => ({
      role: t.role === "asistente" || t.role === "equipo" ? t.role : "cliente",
      text: String(t.text ?? "").slice(0, 2000),
    })) as ChatTurn[];
    if (!history.length || history[history.length - 1].role !== "cliente") throw new AgentError("Escribe un mensaje como cliente.", "sin_mensaje");
    const state: AgentState = body.state && typeof body.state === "object"
      ? { data: { ...(body.state.data ?? {}) }, catalogs_sent: Array.isArray(body.state.catalogs_sent) ? body.state.catalogs_sent.slice(0, 5).map(String) : [] }
      : { data: {} };
    const out = await runAgent({ settings, knowledge, history, state, call, context });
    await logRun({ mode, userId, model: out.model, usage: out.usage, latency: Date.now() - started, tools: out.events.map((e) => e.type), flags: out.flags, blocked: !!out.blocked, cost: price(out.usage), outcome: out.state.outcome ?? null });
    return json(out);
  } catch (e) {
    const err = e instanceof AgentError ? e : new AgentError(e instanceof Error ? e.message : "Error inesperado", "interno", 500);
    if (err.code !== "sin_sesion" && err.code !== "sin_permiso") {
      await logRun({ mode, userId, model: null, usage: { input: 0, output: 0 }, latency: Date.now() - started, tools: [], error: err.message });
    }
    return json({ error: err.message, code: err.code }, err.status);
  }
});

async function logRun(r: { mode: string; userId: string | null; model: string | null; usage: { input: number; output: number }; latency: number; tools: string[]; error?: string; flags?: string[]; blocked?: boolean; cost?: number; outcome?: string | null }) {
  try {
    await admin.from("bot_ai_runs").insert({
      mode: r.mode,
      created_by: r.userId,
      model: r.model,
      input_tokens: r.usage.input,
      output_tokens: r.usage.output,
      latency_ms: r.latency,
      tools: r.tools,
      error: r.error ?? null,
      flags: r.flags ?? [],
      blocked: r.blocked ?? false,
      cost_usd: r.cost ?? 0,
      outcome: r.outcome ?? null,
    });
  } catch {
    // El registro de consumo nunca debe tumbar la respuesta.
  }
}
