import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { AvatarGroup } from "@/components/ui/display";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { CRM_ROLES, capabilities, roleColor, roleRank, type Capability } from "@/lib/roles";
import { getTr } from "@/lib/i18n/server";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Roles y permisos") };
}

type Role = { id: string; code: string; name: string; description: string | null };

/** Roles en palabras: qué puede hacer cada uno y quién lo tiene. Los permisos técnicos quedan en un desplegable. */
export default async function RolesPage() {
  const tr = await getTr(ADMIN);
  const user = await getCurrentUser();
  if (!user.permissions.has("admin.users.read")) redirect("/");
  const supabase = await createClient();
  const [{ data: roles }, { data: perms }, { data: grants }, { data: members }] = await Promise.all([
    supabase.from("roles").select("id, code, name, description"),
    supabase.from("permissions").select("code, description").order("code"),
    supabase.from("role_permissions").select("role_id, permission_code"),
    supabase.from("user_roles").select("role_id, profiles(full_name, email, is_active)"),
  ]);
  const ordered = ((roles ?? []) as Role[]).sort((a, b) => roleRank(a.code) - roleRank(b.code));
  const permsOf = (id: string) => new Set((grants ?? []).filter((g) => g.role_id === id).map((g) => g.permission_code as string));
  const peopleOf = (id: string) =>
    ((members ?? []) as unknown as { role_id: string; profiles: { full_name: string | null; email: string; is_active: boolean } | null }[])
      .filter((m) => m.role_id === id && m.profiles?.is_active)
      .map((m) => m.profiles!.full_name || m.profiles!.email);
  const descOf = new Map(((perms ?? []) as { code: string; description: string | null }[]).map((p) => [p.code, p.description]));
  const crm = ordered.filter((r) => CRM_ROLES.includes(r.code));
  const other = ordered.filter((r) => !CRM_ROLES.includes(r.code));

  return (
    <div className="space-y-4">
      <PageHeader
        title={tr("Roles y permisos")}
        count={ordered.length}
        lead={tr("Qué puede hacer cada rol, en palabras, y quién lo tiene.")}
        description={tr("Qué puede hacer cada rol, en palabras. Lo aplica la base de datos: aunque alguien escriba la dirección de una página, no verá lo que su rol no permite. Las personas se asignan a un rol en Usuarios.")}
      />

      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {crm.map((r, i) => (
          <RoleCard key={r.id} role={r} caps={capabilities(permsOf(r.id))} people={peopleOf(r.id)} technical={[...permsOf(r.id)].sort().map((c) => ({ code: c, description: descOf.get(c) ?? null }))} delay={i * 40} />
        ))}
      </div>

      {other.length > 0 && (
        <details className="group rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)">
          <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm font-semibold text-(--ink)">
            {tr("Otros roles (operación y finanzas del ERP)")}
            <span className="text-xs font-normal text-(--ink-muted) group-open:hidden">{tr("{n} roles · ver", { n: other.length })}</span>
          </summary>
          <div className="grid gap-3 border-t border-(--border-card) p-5 sm:grid-cols-2 xl:grid-cols-3">
            {other.map((r) => {
              const people = peopleOf(r.id);
              return (
                <div key={r.id} className="flex items-center justify-between gap-3 rounded-xl border border-(--border-card) px-4 py-3">
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 text-sm font-medium text-(--ink)">
                      <span className="size-2 rounded-full" style={{ backgroundColor: roleColor(r.code) }} />
                      {r.name}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-(--ink-muted)">{r.description}</span>
                  </span>
                  {people.length ? <AvatarGroup names={people} max={3} size={24} /> : <span className="text-xs text-(--ink-muted)">{tr("Nadie")}</span>}
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}

const LEVEL = {
  todo: { label: "Todos", cls: "bg-ok/10 text-ok" },
  propio: { label: "Solo los suyos", cls: "bg-info/10 text-info" },
  no: { label: "No", cls: "bg-(--surface-subtle) text-(--ink-muted)/70" },
} as const;

async function RoleCard({ role, caps, people, technical, delay }: { role: Role; caps: Capability[]; people: string[]; technical: { code: string; description: string | null }[]; delay: number }) {
  const tr = await getTr(ADMIN);
  const areas = [...new Set(caps.map((c) => c.area))];
  return (
    <section className="flex flex-col overflow-hidden rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)" style={{ animation: `maya-fade-up 280ms ease-out ${delay}ms both` }}>
      <header className="flex items-start justify-between gap-3 border-b border-(--border-card) px-5 py-4" style={{ boxShadow: `inset 0 3px 0 ${roleColor(role.code)}` }}>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-(--ink)">{role.name}</h2>
          <p className="mt-0.5 text-xs text-(--ink-muted)">{role.description}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {people.length ? <AvatarGroup names={people} max={4} size={26} /> : null}
          <span className="text-xs text-(--ink-muted)">
            {people.length === 1 ? tr("1 persona") : tr("{n} personas", { n: people.length })}
          </span>
        </div>
      </header>
      <div className="flex-1 space-y-4 px-5 py-4">
        {areas.map((area) => (
          <div key={area}>
            <p className="mb-1.5 text-xs font-medium text-(--ink-muted)">{area}</p>
            <ul className="space-y-1">
              {caps
                .filter((c) => c.area === area)
                .map((c) => (
                  <li key={c.label} className="flex items-center justify-between gap-3 text-sm">
                    <span className={c.level === "no" ? "text-(--ink-muted)/70" : "text-(--ink)"}>{c.label}</span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${LEVEL[c.level].cls}`}>{c.label.startsWith(tr("Ver")) || c.label.startsWith(tr("Editar")) ? tr(LEVEL[c.level].label) : c.level === "no" ? tr("No") : tr("Sí")}</span>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      <details className="border-t border-(--border-card) px-5 py-3 text-xs">
        <summary className="cursor-pointer list-none font-medium text-(--ink-muted) hover:text-(--ink)">{tr("Ver permisos técnicos ({n})", { n: technical.length })}</summary>
        <ul className="mt-2 space-y-1">
          {technical.map((t) => (
            <li key={t.code} className="flex justify-between gap-3">
              <span className="text-(--ink)">{t.description ?? t.code}</span>
              <code className="shrink-0 text-xs text-(--ink-muted)">{t.code}</code>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
