import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { TeamEditor, type TeamPerson } from "./team-editor";

export const metadata = { title: "Equipo de ventas" };

export default async function SalesTeamPage() {
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.config.manage")) redirect("/");
  const supabase = await createClient();
  const [{ data: profiles }, { data: team }, { data: roles }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, email, job_title").eq("is_active", true).order("full_name"),
    supabase.from("crm_sales_team").select("user_id, region, is_active"),
    supabase.from("user_roles").select("user_id, roles(name)"),
  ]);
  const teamBy = new Map((team ?? []).map((t) => [t.user_id as string, t]));
  const rolesBy = new Map<string, string[]>();
  for (const r of (roles ?? []) as { user_id: string; roles: { name: string } | { name: string }[] | null }[]) {
    const names = Array.isArray(r.roles) ? r.roles.map((x) => x.name) : r.roles ? [r.roles.name] : [];
    rolesBy.set(r.user_id, [...(rolesBy.get(r.user_id) ?? []), ...names]);
  }
  const people: TeamPerson[] = (profiles ?? []).map((p) => {
    const t = teamBy.get(p.id);
    return {
      id: p.id,
      name: p.full_name || p.email,
      email: p.email,
      roles: rolesBy.get(p.id) ?? [],
      inTeam: Boolean(t?.is_active),
      region: (t?.region as string | null) ?? null,
    };
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administración"
        title="Equipo de ventas"
        description="Quién aparece como vendedor en los filtros, en «Persona» y al asignar leads. Quitar a alguien no borra sus registros."
      />
      <TeamEditor people={people} />
    </div>
  );
}
