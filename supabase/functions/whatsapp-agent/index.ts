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
import { createClient } from "npm:@supabase/supabase-js@2";
import { type AgentSettings, type AgentState, type CallClaude, type ChatTurn, type ClaudeResponse, type Expectations, type KnowledgeItem, checkExpectations, runAgent } from "./agent.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

class AgentError extends Error {
  constructor(message: string, public code: string, public status = 400) {
    super(message);
  }
}

/** Cliente de la API de Claude; si el modelo configurado no existe, elige el Sonnet más reciente disponible. */
function claudeClient(apiKey: string): CallClaude {
  let fallback: string | null = null;
  const post = (body: Record<string, unknown>) =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return async (body) => {
    if (fallback) body = { ...body, model: fallback };
    let res = await post(body);
    if (res.status === 404) {
      const list = await fetch("https://api.anthropic.com/v1/models?limit=100", { headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" } });
      const models = list.ok ? ((await list.json()).data as { id: string }[]) : [];
      const pick = models.find((m) => m.id.includes("sonnet")) ?? models[0];
      if (!pick) throw new AgentError("No se encontró un modelo de Claude disponible para esta llave.", "sin_modelo", 502);
      fallback = pick.id;
      res = await post({ ...body, model: fallback });
    }
    if (res.status === 401) throw new AgentError("La llave de Claude no es válida. Revisa el secreto ANTHROPIC_API_KEY.", "llave_invalida", 502);
    if (res.status === 429) throw new AgentError("Claude está ocupado o se alcanzó el límite de uso. Intenta en un momento.", "limite", 502);
    if (res.status === 400) {
      const err = await res.text();
      if (/credit|billing/i.test(err)) throw new AgentError("La cuenta de Claude no tiene saldo. Agrega créditos en la consola de Anthropic.", "sin_saldo", 502);
      throw new AgentError(`Claude rechazó la solicitud: ${err.slice(0, 200)}`, "solicitud", 502);
    }
    if (!res.ok) throw new AgentError(`Claude respondió ${res.status}. Intenta de nuevo.`, "claude", 502);
    return (await res.json()) as ClaudeResponse;
  };
}

async function loadContext(userClient: ReturnType<typeof createClient>) {
  const [{ data: settings }, { data: kb }] = await Promise.all([
    userClient.from("bot_ai_settings").select("*").eq("id", 1).maybeSingle(),
    userClient.from("bot_knowledge").select("category, title, content, questions, keywords").eq("is_active", true).order("position"),
  ]);
  if (!settings) throw new AgentError("No tienes permiso para usar el asistente.", "sin_permiso", 403);
  return { settings: settings as unknown as AgentSettings, knowledge: (kb ?? []) as KnowledgeItem[] };
}

/** Corre una prueba guardada: la conversación del ejemplo hasta el último mensaje de la persona. */
async function runExample(exampleId: string, settings: AgentSettings, knowledge: KnowledgeItem[], call: CallClaude) {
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
  for (let i = 0; i <= lastClient; i++) {
    const m = msgs[i];
    if (m.role === "asistente") continue;
    history.push({ role: "cliente", text: m.text });
    last = await runAgent({ settings, knowledge, history: [...history], state, call });
    usage.input += last.usage.input;
    usage.output += last.usage.output;
    state = last.state;
    history.push({ role: "asistente", text: last.reply });
    if (state.outcome) break;
  }
  const check = checkExpectations(last!, (ex.expectations ?? {}) as Expectations);
  const result = { ok: check.ok, problems: check.problems, reply: last!.reply, outcome: state.outcome ?? null, data: state.data, transcript: history };
  await admin.from("bot_examples").update({ last_result: result, last_run_at: new Date().toISOString() }).eq("id", exampleId);
  return { ...result, usage, model: last!.model, events: last!.events };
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

    const { settings, knowledge } = await loadContext(userClient);
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new AgentError("Falta la llave de Claude. Guárdala como secreto ANTHROPIC_API_KEY en Supabase (Edge Functions → Secrets).", "sin_llave", 503);
    const call = claudeClient(apiKey);

    if (mode === "prueba") {
      const out = await runExample(String(body.example_id ?? ""), settings, knowledge, call);
      await logRun({ mode, userId, model: out.model, usage: out.usage, latency: Date.now() - started, tools: out.events.map((e) => e.type) });
      return json(out);
    }

    const history = (Array.isArray(body.history) ? body.history : []).slice(-40).map((t: ChatTurn) => ({
      role: t.role === "asistente" || t.role === "equipo" ? t.role : "cliente",
      text: String(t.text ?? "").slice(0, 2000),
    })) as ChatTurn[];
    if (!history.length || history[history.length - 1].role !== "cliente") throw new AgentError("Escribe un mensaje como cliente.", "sin_mensaje");
    const state: AgentState = body.state && typeof body.state === "object" ? { data: { ...(body.state.data ?? {}) } } : { data: {} };
    const out = await runAgent({ settings, knowledge, history, state, call });
    await logRun({ mode, userId, model: out.model, usage: out.usage, latency: Date.now() - started, tools: out.events.map((e) => e.type) });
    return json(out);
  } catch (e) {
    const err = e instanceof AgentError ? e : new AgentError(e instanceof Error ? e.message : "Error inesperado", "interno", 500);
    if (err.code !== "sin_sesion" && err.code !== "sin_permiso") {
      await logRun({ mode, userId, model: null, usage: { input: 0, output: 0 }, latency: Date.now() - started, tools: [], error: err.message });
    }
    return json({ error: err.message, code: err.code }, err.status);
  }
});

async function logRun(r: { mode: string; userId: string | null; model: string | null; usage: { input: number; output: number }; latency: number; tools: string[]; error?: string }) {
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
    });
  } catch {
    // El registro de consumo nunca debe tumbar la respuesta.
  }
}
