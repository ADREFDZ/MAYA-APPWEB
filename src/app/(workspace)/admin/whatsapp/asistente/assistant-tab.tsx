import { createClient } from "@/lib/supabase/server";
import { AssistantView } from "./assistant-view";
import type { AiSettingsRow, CatalogRow, ExampleRow, GapRow, KnowledgeRow, LiveMetrics, UsageSummary } from "./types";
import { getTr } from "@/lib/i18n/server";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

const SETTINGS_COLS =
  "enabled, model, assistant_name, persona, goal, required_fields, supplier_fields, handoff_rules, forbidden, closing_instruction, max_turns, updated_at, test_only, daily_budget_usd, price_input_per_mtok, price_output_per_mtok, max_msgs_per_minute, burst_wait_seconds, max_msgs_per_day, max_catalogs, max_strikes, allowed_domains, allowed_phones";

type Run = { conversation_id: string | null; mode: string; outcome: string | null; flags: string[] | null; blocked: boolean | null; cost_usd: number | null; latency_ms: number | null; error: string | null; input_tokens: number | null; output_tokens: number | null; created_at: string };

/** Día (AAAA-MM-DD) en la zona de MAYA. */
const mxDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

function liveMetrics(runs: Run[], ads: { id: string }[], aiOff: number): LiveMetrics {
  const live = runs.filter((r) => r.mode === "live");
  const today = mxDay(new Date());
  const convs = new Set(live.map((r) => r.conversation_id).filter(Boolean));
  const byOutcome = (o: string) => new Set(live.filter((r) => r.outcome === o).map((r) => r.conversation_id)).size;
  const registered = new Set(live.filter((r) => r.outcome === "prospecto" || r.outcome === "proveedor").map((r) => r.conversation_id));
  const ok = live.filter((r) => !r.error && r.latency_ms);
  const daily = new Map<string, { cost: number; replies: number }>();
  for (let i = 29; i >= 0; i--) daily.set(mxDay(new Date(Date.now() - i * 86_400_000)), { cost: 0, replies: 0 });
  for (const r of live) {
    const d = daily.get(mxDay(new Date(r.created_at)));
    if (d) {
      d.cost += Number(r.cost_usd ?? 0);
      if (!r.error) d.replies++;
    }
  }
  return {
    conversations: convs.size,
    replies: live.filter((r) => !r.error).length,
    prospects: byOutcome("prospecto"),
    suppliers: byOutcome("proveedor"),
    advisors: byOutcome("asesor"),
    handoffs: byOutcome("ayuda"),
    blocked: live.filter((r) => r.blocked).length,
    manipulation: live.filter((r) => r.flags?.includes("manipulacion")).length,
    aiOff,
    errors: live.filter((r) => r.error).length,
    costMonth: live.reduce((s, r) => s + Number(r.cost_usd ?? 0), 0),
    costToday: live.filter((r) => mxDay(new Date(r.created_at)) === today).reduce((s, r) => s + Number(r.cost_usd ?? 0), 0),
    avgLatencyMs: ok.length ? Math.round(ok.reduce((s, r) => s + Number(r.latency_ms), 0) / ok.length) : null,
    fromAds: ads.length,
    fromAdsRegistered: ads.filter((a) => registered.has(a.id)).length,
    daily: [...daily.entries()].map(([day, v]) => ({ day, cost: Math.round(v.cost * 100) / 100, replies: v.replies })),
  };
}

/** Pestaña «Asistente IA» de Administración → WhatsApp (datos del servidor; la vista se actualiza en tiempo real). */
export async function AssistantTab() {
  const tr = await getTr(WHATSAPP);
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: settings }, { data: knowledge }, { data: examples }, { data: runs }, { data: catalogs }, { data: gaps }, { data: ads }, { count: aiOff }] = await Promise.all([
    supabase.from("bot_ai_settings").select(SETTINGS_COLS).eq("id", 1).maybeSingle(),
    supabase.from("bot_knowledge").select("id, category, title, content, questions, keywords, is_active, position, updated_at").order("position"),
    supabase.from("bot_examples").select("id, title, messages, expectations, last_result, last_run_at, is_active, position").order("position"),
    supabase.from("bot_ai_runs").select("conversation_id, mode, outcome, flags, blocked, cost_usd, latency_ms, error, input_tokens, output_tokens, created_at").gte("created_at", since).order("created_at").limit(10000),
    supabase.from("bot_catalogs").select("id, title, description, storage_path, file_name, file_size, is_active, position, updated_at").order("position"),
    supabase.from("bot_gaps").select("id, question, reason, status, knowledge_id, created_at").eq("status", "nuevo").order("created_at", { ascending: false }).limit(500),
    supabase.from("conversations").select("id").not("ad_referral", "is", null).gte("created_at", since).limit(5000),
    supabase.from("conversations").select("id", { count: "exact", head: true }).eq("ai_blocked", true),
  ]);
  if (!settings) return <p className="text-sm text-ink-muted">{tr("Tu rol no tiene acceso al asistente de IA.")}</p>;

  const usage: UsageSummary = { runs: 0, input: 0, output: 0, errors: 0 };
  for (const r of (runs ?? []) as Run[]) {
    usage.runs++;
    usage.input += r.input_tokens ?? 0;
    usage.output += r.output_tokens ?? 0;
    if (r.error) usage.errors++;
  }

  return (
    <AssistantView
      settings={settings as unknown as AiSettingsRow}
      knowledge={(knowledge ?? []) as KnowledgeRow[]}
      examples={(examples ?? []) as unknown as ExampleRow[]}
      usage={usage}
      catalogs={(catalogs ?? []) as CatalogRow[]}
      gaps={(gaps ?? []) as GapRow[]}
      metrics={liveMetrics((runs ?? []) as Run[], (ads ?? []) as { id: string }[], aiOff ?? 0)}
    />
  );
}
