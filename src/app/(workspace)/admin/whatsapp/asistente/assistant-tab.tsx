import { createClient } from "@/lib/supabase/server";
import { AssistantView } from "./assistant-view";
import type { AiSettingsRow, ExampleRow, KnowledgeRow, UsageSummary } from "./types";

/** Pestaña «Asistente IA» de Administración → WhatsApp (datos del servidor; la vista se actualiza en tiempo real). */
export async function AssistantTab() {
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: settings }, { data: knowledge }, { data: examples }, { data: runs }] = await Promise.all([
    supabase
      .from("bot_ai_settings")
      .select("enabled, model, assistant_name, persona, goal, required_fields, handoff_rules, forbidden, closing_instruction, max_turns, updated_at")
      .eq("id", 1)
      .maybeSingle(),
    supabase.from("bot_knowledge").select("id, category, title, content, questions, keywords, is_active, position, updated_at").order("position"),
    supabase.from("bot_examples").select("id, title, messages, expectations, last_result, last_run_at, is_active, position").order("position"),
    supabase.from("bot_ai_runs").select("input_tokens, output_tokens, error").gte("created_at", since).limit(5000),
  ]);
  if (!settings) return <p className="text-sm text-ink-muted">Tu rol no tiene acceso al asistente de IA.</p>;

  const usage: UsageSummary = { runs: 0, input: 0, output: 0, errors: 0 };
  for (const r of runs ?? []) {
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
    />
  );
}
