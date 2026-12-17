import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { roleRank } from "@/lib/roles";
import { UsersView, type UserRow } from "./users-view";
import { getTr } from "@/lib/i18n/server";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import { Notice } from "@/components/ui";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Usuarios") };
}

/** Usuarios: quién entra, con qué rol, en qué equipos y si es una cuenta de prueba. */
export default async function UsuariosPage() {
  const user = await getCurrentUser();
  if (!user.permissions.has("admin.users.read")) redirect("/");

  const tr = await getTr(ADMIN);
  const supabase = await createClient();
  const [users, logins, roles, teams, members, mfa] = await Promise.all([
    supabase.from("profiles").select("id, email, full_name, job_title, is_active, user_roles(roles(code, name))").order("full_name"),
    supabase.rpc("admin_user_last_sign_in"),
    supabase.from("roles").select("code, name"),
    supabase.from("crm_teams").select("id, name, color").order("name"),
    supabase.from("crm_team_members").select("team_id, user_id"),
    supabase.rpc("admin_users_mfa"),
  ]);
  const last = new Map(((logins.data ?? []) as { id: string; last_sign_in_at: string | null }[]).map((l) => [l.id, l.last_sign_in_at]));
  const mfaDevices = new Map(((mfa.data ?? []) as { user_id: string; devices: number }[]).map((m) => [m.user_id, m.devices]));
  const teamList = (teams.data ?? []) as { id: string; name: string; color: string }[];
  const memberRows = (members.data ?? []) as { team_id: string; user_id: string }[];
  const rows: UserRow[] = ((users.data ?? []) as unknown as {
    id: string; email: string; full_name: string | null; job_title: string | null; is_active: boolean;
    user_roles: { roles: { code: string; name: string } | null }[];
  }[]).map((u) => ({
    id: u.id,
    email: u.email,
    name: u.full_name || "Sin nombre",
    jobTitle: u.job_title,
    active: u.is_active,
    isTest: u.email.toLowerCase().endsWith("@test.local"),
    roles: u.user_roles.flatMap((r) => (r.roles ? [r.roles] : [])).sort((a, b) => roleRank(a.code) - roleRank(b.code)),
    teams: memberRows.filter((m) => m.user_id === u.id).map((m) => m.team_id),
    lastSignIn: last.get(u.id) ?? null,
    mfa: (mfaDevices.get(u.id) ?? 0) > 0,
  }));

  return (
    <div className="space-y-4">
      {users.error && <Notice tone="danger" title={tr("No se pudieron cargar los usuarios.")}>{tr("Recarga la página; si sigue igual, avisa a Sistemas.")}</Notice>}
      <UsersView
        rows={rows}
        roles={((roles.data ?? []) as { code: string; name: string }[]).sort((a, b) => roleRank(a.code) - roleRank(b.code))}
        teams={teamList}
      />
    </div>
  );
}
