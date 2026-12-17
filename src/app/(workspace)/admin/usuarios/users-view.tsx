"use client";

import { useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import {
  Avatar,
  Badge,
  Button,
  DataTable,
  EmptyState,
  FilterSelect,
  PageHeader,
  PagerFooter,
  SearchInput,
  ViewTabs,
  cn,
  useListView,
  usePager,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { scopeHref } from "@/lib/space-routes";
import { roleColor } from "@/lib/roles";
import { useTr } from "@/lib/i18n/client";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import { dateFormat } from "@/lib/i18n/format";

export type UserRow = {
  id: string;
  email: string;
  name: string;
  jobTitle: string | null;
  active: boolean;
  isTest: boolean;
  roles: { code: string; name: string }[];
  teams: string[];
  lastSignIn: string | null;
  /** Tiene la verificación en dos pasos activada. */
  mfa: boolean;
};
type Team = { id: string; name: string; color: string };
type View = "activos" | "sin_rol" | "prueba" | "inactivos" | "todos";
type Access = "" | "30" | "viejo" | "nunca";

const dateFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" });
const daysAgo = (iso: string | null) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);
const accessOf = (u: UserRow): Exclude<Access, ""> => {
  const d = daysAgo(u.lastSignIn);
  return d === null ? "nunca" : d <= 30 ? "30" : "viejo";
};

/**
 * Usuarios con el molde «Lista» (ADR-113): pestañas Activos, Sin rol, Prueba, Inactivos y Todos; buscador; filtros
 * de rol, equipo y último acceso (con conteo); 5 columnas (persona con verificación en dos pasos, rol, equipos,
 * último acceso y estado) y 50 por página. Cada persona abre su ficha (rol, estado, equipos y verificación).
 */
export function UsersView({ rows, roles, teams }: { rows: UserRow[]; roles: { code: string; name: string }[]; teams: Team[] }) {
  const tr = useTr(ADMIN);
  const pathname = usePathname();
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [team, setTeam] = useState("");
  const [access, setAccess] = useState<Access>("");
  const teamBy = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);

  const views: ListView<View, UserRow>[] = [
    { value: "activos", label: tr("Activos"), test: (u) => u.active },
    { value: "sin_rol", label: tr("Sin rol"), test: (u) => u.active && !u.roles.length },
    { value: "prueba", label: tr("Prueba"), test: (u) => u.active && u.isTest },
    { value: "inactivos", label: tr("Inactivos"), test: (u) => !u.active },
    { value: "todos", label: tr("Todos") },
  ];
  const { view, setView, counts, inView } = useListView(views, "activos", rows);

  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((u) => {
      if (!inView(u)) return false;
      if (role && !(role === "_sin" ? !u.roles.length : u.roles.some((r) => r.code === role))) return false;
      if (team && !u.teams.includes(team)) return false;
      if (access && accessOf(u) !== access) return false;
      return !t || [u.name, u.email, u.jobTitle].some((v) => v?.toLowerCase().includes(t));
    });
  }, [rows, inView, q, role, team, access]);
  const { top, shown, footer } = usePager(visible, `${view}|${q}|${role}|${team}|${access}`);

  const inViewRows = rows.filter(inView);
  const roleOptions: FacetOption[] = [
    ...roles.map((r) => ({ value: r.code, label: r.name, count: inViewRows.filter((u) => u.roles.some((x) => x.code === r.code)).length })).filter((o) => o.count > 0),
    ...(inViewRows.some((u) => !u.roles.length) ? [{ value: "_sin", label: tr("Sin rol"), count: inViewRows.filter((u) => !u.roles.length).length }] : []),
  ];
  const teamOptions: FacetOption[] = teams.map((t) => ({ value: t.id, label: t.name, count: inViewRows.filter((u) => u.teams.includes(t.id)).length })).filter((o) => o.count > 0);
  const accessOptions: FacetOption[] = (["30", "viejo", "nunca"] as const).map((a) => ({
    value: a,
    label: a === "30" ? tr("En los últimos 30 días") : a === "viejo" ? tr("Hace más de 30 días") : tr("Nunca ha entrado"),
    count: inViewRows.filter((u) => accessOf(u) === a).length,
  }));
  const anyFilter = !!(q.trim() || role || team || access);
  const clearAll = () => { setQ(""); setRole(""); setTeam(""); setAccess(""); };

  const roleChip = (r: { code: string; name: string }) => (
    <span key={r.code} className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium" style={{ backgroundColor: `color-mix(in srgb, ${roleColor(r.code)} 13%, white)`, color: `color-mix(in srgb, ${roleColor(r.code)} 85%, black)` }}>
      {r.name}
    </span>
  );

  const columns: DataColumn<UserRow>[] = [
    {
      key: "persona",
      header: tr("Persona"),
      card: "title",
      className: "min-w-64",
      cell: (u) => (
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={u.name} size={36} className="max-md:hidden" />
          <span className="block min-w-0">
            <span className="flex flex-wrap items-center gap-1.5 font-medium text-(--ink)">
              {u.name}
              {u.isTest ? (
                <Badge tone="warning">{tr("Prueba")}</Badge>
              ) : (
                <Badge tone={u.mfa ? "ok" : "neutral"} title={u.mfa ? tr("Verificación en dos pasos activada") : tr("Sin verificación en dos pasos")}>{u.mfa ? tr("2 pasos") : tr("Sin 2 pasos")}</Badge>
              )}
            </span>
            <span className="block truncate text-xs text-(--ink-muted)">{[u.email, u.jobTitle].filter(Boolean).join(" · ")}</span>
          </span>
        </span>
      ),
    },
    {
      key: "rol",
      header: tr("Rol"),
      card: "sub",
      cell: (u) => <span className="flex flex-wrap gap-1">{u.roles.length ? u.roles.map(roleChip) : <Badge tone="danger">{tr("Sin rol")}</Badge>}</span>,
    },
    {
      key: "equipos",
      header: tr("Equipos"),
      card: "meta",
      cell: (u) =>
        u.teams.length ? (
          <span className="flex flex-wrap gap-1">
            {u.teams.map((id) => {
              const t = teamBy.get(id);
              return t ? (
                <span key={id} className="flex items-center gap-1 whitespace-nowrap rounded-full bg-(--surface-subtle) px-2 py-0.5 text-xs text-(--ink)">
                  <span className="size-1.5 rounded-full" style={{ backgroundColor: t.color }} />
                  {t.name}
                </span>
              ) : null;
            })}
          </span>
        ) : (
          <span className="text-(--ink-muted) max-md:hidden">—</span>
        ),
    },
    {
      key: "acceso",
      header: tr("Último acceso"),
      card: "meta",
      className: "whitespace-nowrap",
      cell: (u) => {
        const d = daysAgo(u.lastSignIn);
        return u.lastSignIn ? (
          <span className="block">
            {d === 0 ? tr("Hoy") : d === 1 ? tr("Ayer") : tr("Hace {d} días", { d: d ?? 0 })}
            <span className="block text-xs text-(--ink-muted) max-md:hidden">{dateFmt.format(new Date(u.lastSignIn))}</span>
          </span>
        ) : (
          <span className="text-(--ink-muted)">{tr("Nunca ha entrado")}</span>
        );
      },
    },
    { key: "estado", header: tr("Estado"), card: "status", cell: (u) => <Badge tone={u.active ? "ok" : "neutral"}>{u.active ? tr("Activo") : tr("Inactivo")}</Badge> },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Usuarios")}
        count={counts[view]}
        lead={tr("Quién entra al sistema, con qué rol y en qué equipos.")}
        description={tr("Las cuentas de acceso se crean en Supabase (Authentication → Users → Add user). Aquí se asignan rol y estado; los equipos se arman en Administración → Equipos. Las cuentas @test.local se marcan como «Prueba».")}
      />
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de usuarios")} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-80">
          <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar nombre o correo…")} aria-label={tr("Buscar usuarios")} />
        </div>
        <FilterSelect label={tr("Rol")} value={role} options={roleOptions} onChange={setRole} />
        <FilterSelect label={tr("Equipo")} value={team} options={teamOptions} onChange={setTeam} />
        <FilterSelect label={tr("Último acceso")} value={access} options={accessOptions} onChange={(v) => setAccess(v as Access)} />
        {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
      </div>
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(u) => u.id}
        href={(u) => scopeHref(`/admin/usuarios/${u.id}`, pathname)}
        rowClassName={(u) => cn(!u.active && "opacity-60")}
        empty={<EmptyState variant="search" compact title={tr("Nadie coincide con los filtros.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />}
        footer={<PagerFooter {...footer} />}
      />
    </div>
  );
}
