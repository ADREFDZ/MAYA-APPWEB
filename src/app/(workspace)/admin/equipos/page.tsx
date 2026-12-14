import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { TeamsView, type Person, type Team } from "./teams-view";
import { getTr } from "@/lib/i18n/server";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Equipos") };
}

export default async function TeamsPage() {
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.config.manage")) redirect("/");
  const supabase = await createClient();
  const [teams, members, profiles, roles, sales] = await Promise.all([
    supabase.from("crm_teams").select("id, code, name, description, color, leader_id, is_system").order("is_system", { ascending: false }).order("name"),
    supabase.from("crm_team_members").select("team_id, user_id"),
    supabase.from("profiles").select("id, full_name, email, job_title, is_active").eq("is_active", true).order("full_name"),
    supabase.from("user_roles").select("user_id, roles(name)"),
    supabase.from("crm_sales_team").select("user_id, region"),
  ]);
  const roleBy = new Map<string, string[]>();
  for (const r of (roles.data ?? []) as unknown as { user_id: string; roles: { name: string } | null }[]) {
    if (r.roles) roleBy.set(r.user_id, [...(roleBy.get(r.user_id) ?? []), r.roles.name]);
  }
  const regionBy = new Map(((sales.data ?? []) as { user_id: string; region: string | null }[]).map((s) => [s.user_id, s.region]));
  const people: Person[] = ((profiles.data ?? []) as { id: string; full_name: string | null; email: string; job_title: string | null }[]).map((p) => ({
    id: p.id,
    name: p.full_name || p.email,
    email: p.email,
    roles: roleBy.get(p.id) ?? [],
    region: regionBy.get(p.id) ?? null,
    isTest: p.email.toLowerCase().endsWith("@test.local"),
  }));
  const list: Team[] = ((teams.data ?? []) as Omit<Team, "members">[]).map((t) => ({
    ...t,
    members: ((members.data ?? []) as { team_id: string; user_id: string }[]).filter((m) => m.team_id === t.id).map((m) => m.user_id),
  }));

  return (
    <>
      <LiveRefresh topics={["crm:teams:all"]} />
      <TeamsView teams={list} people={people} missing={Boolean(teams.error)} />
    </>
  );
}
