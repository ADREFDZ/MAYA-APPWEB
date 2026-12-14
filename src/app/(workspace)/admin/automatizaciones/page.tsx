import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import type { RuleRow } from "@/lib/crm/automations";
import { loadPeople, type CrmOption } from "@/lib/crm/data";
import { parseLayout } from "@/lib/crm/layout";
import { AutomationsPanel, type RunRow } from "./automations-panel";
import { getTr } from "@/lib/i18n/server";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Automatizaciones") };
}

export default async function AutomationsPage() {
  const tr = await getTr(ADMIN);
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.config.manage")) redirect("/");
  const supabase = await createClient();
  const [rules, runs, people, options, layouts, teams] = await Promise.all([
    supabase.from("crm_rules").select("*").order("kind").order("created_at"),
    supabase
      .from("crm_rule_runs")
      .select("id, rule_id, source, started_at, finished_at, affected, status, error, items, triggered_by")
      .order("started_at", { ascending: false })
      .limit(300),
    loadPeople(),
    supabase.from("crm_options").select("id, list, code, label, position, is_active, color").order("position"),
    supabase.from("crm_board_settings").select("kind, layout"),
    supabase.from("crm_teams").select("id, name").eq("is_active", true).order("name"),
  ]);

  const layoutByKind = {
    lead: parseLayout(layouts.data?.find((l) => l.kind === "lead")?.layout),
    deal: parseLayout(layouts.data?.find((l) => l.kind === "deal")?.layout),
  };

  return (
    <AutomationsPanel
      rules={(rules.data ?? []) as RuleRow[]}
      runs={(runs.data ?? []) as RunRow[]}
      names={people.names}
      sellers={people.sellers}
      teams={(teams.data ?? []) as { id: string; name: string }[]}
      options={(options.data ?? []) as CrmOption[]}
      layouts={layoutByKind}
      loadError={rules.error ? tr("No se pudieron cargar las automatizaciones.") : null}
    />
  );
}
