"use client";

import { useMemo, useState } from "react";
import { Avatar } from "@/components/ui/display";
import { EmptyRow, InfoHint, SearchInput, SegmentedControl, Select, Table, TD, TH, THead, TR, cn } from "@/components/ui";
import { ScopedLink } from "@/components/layout/scoped-link";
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

const dateFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" });
const daysAgo = (iso: string | null) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);

type Focus = "todos" | "prueba" | "sin_rol" | "recientes";

export function UsersView({ rows, roles, teams }: { rows: UserRow[]; roles: { code: string; name: string }[]; teams: Team[] }) {
  const tr = useTr(ADMIN);
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [team, setTeam] = useState("");
  const [status, setStatus] = useState<"activos" | "inactivos" | "todos">("activos");
  const [kind, setKind] = useState<"todas" | "reales" | "prueba">("todas");
  const [focus, setFocus] = useState<Focus>("todos");
  const teamBy = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);

  const byStatus = rows.filter((u) => (status === "todos" ? true : status === "activos" ? u.active : !u.active));
  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return byStatus.filter((u) => {
      if (kind === "reales" && u.isTest) return false;
      if (kind === "prueba" && !u.isTest) return false;
      if (role && !(role === "_sin" ? !u.roles.length : u.roles.some((r) => r.code === role))) return false;
      if (team && !u.teams.includes(team)) return false;
      if (focus === "prueba" && !u.isTest) return false;
      if (focus === "sin_rol" && u.roles.length) return false;
      if (focus === "recientes" && (daysAgo(u.lastSignIn) ?? 999) > 30) return false;
      return !t || [u.name, u.email, u.jobTitle].some((v) => v?.toLowerCase().includes(t));
    });
  }, [byStatus, q, role, team, kind, focus]);

  const active = rows.filter((u) => u.active);
  const stats: { key: Focus; label: string; value: number; tone?: string }[] = [
    { key: "todos", label: "Usuarios activos", value: active.length },
    { key: "recientes", label: tr("Entraron en 30 días"), value: active.filter((u) => (daysAgo(u.lastSignIn) ?? 999) <= 30).length },
    { key: "prueba", label: tr("Cuentas de prueba"), value: active.filter((u) => u.isTest).length, tone: "text-warning" },
    { key: "sin_rol", label: "Sin rol", value: active.filter((u) => !u.roles.length).length, tone: "text-danger" },
  ];
  const distribution = roles
    .map((r) => ({ ...r, real: active.filter((u) => !u.isTest && u.roles.some((x) => x.code === r.code)).length, test: active.filter((u) => u.isTest && u.roles.some((x) => x.code === r.code)).length }))
    .filter((r) => r.real + r.test > 0);
  const maxRole = Math.max(1, ...distribution.map((r) => r.real + r.test));

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-(--ink) sm:text-3xl">{tr("Usuarios")}</h1>
        <InfoHint>{tr("Las cuentas de acceso se crean en Supabase (Authentication → Users → Add user). Aquí se asignan rol y estado; los equipos se arman en Administración → Equipos. Las cuentas @test.local se marcan como «Prueba».")}</InfoHint>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((s) => (
          <button
            key={s.key}
            type="button"
            aria-pressed={focus === s.key}
            onClick={() => setFocus((f) => (f === s.key ? "todos" : s.key))}
            className={cn(
              "rounded-(--radius-card) border bg-white p-4 text-left shadow-(--shadow-card) transition-all hover:-translate-y-0.5",
              focus === s.key && s.key !== "todos" ? "border-(--ink)/40 ring-2 ring-(--ink)/10" : "border-(--border-card)",
            )}
          >
            <p className="text-xs font-medium text-(--ink-muted)">{s.label}</p>
            <p className={cn("mt-1 text-3xl font-semibold tabular-nums", s.value ? (s.tone ?? "text-(--ink)") : "text-(--ink-muted)/50")}>{s.value}</p>
          </button>
        ))}
      </div>

      <section className="rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card)">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-(--ink)">{tr("Personas por rol")}</h2>
          <span className="flex items-center gap-3 text-[11px] text-(--ink-muted)">
            <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm bg-(--ink)/70" /> {tr("Reales")}</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm border border-dashed border-(--ink)/50" /> {tr("Prueba")}</span>
          </span>
        </div>
        <div className="grid gap-x-8 gap-y-2 md:grid-cols-2">
          {distribution.map((r) => (
            <button key={r.code} type="button" onClick={() => setRole((v) => (v === r.code ? "" : r.code))} className={cn("grid grid-cols-[9.5rem_1fr_auto] items-center gap-3 rounded-lg px-2 py-1 text-left text-xs transition-colors hover:bg-(--surface-canvas)", role === r.code && "bg-(--surface-subtle)")}>
              <span className="flex items-center gap-2 truncate text-(--ink)">
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: roleColor(r.code) }} />
                {r.name}
              </span>
              <span className="flex h-2.5 gap-[2px]">
                {r.real > 0 && <span className="h-full rounded-l-sm" style={{ width: `${(r.real / maxRole) * 100}%`, backgroundColor: roleColor(r.code) }} />}
                {r.test > 0 && <span className="h-full rounded-r-sm border border-dashed" style={{ width: `${(r.test / maxRole) * 100}%`, borderColor: roleColor(r.code) }} />}
              </span>
              <span className="w-20 text-right tabular-nums text-(--ink-muted)">
                <span className="font-medium text-(--ink)">{r.real}</span>
                {r.test ? ` + ${r.test} prueba` : ""}
              </span>
            </button>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar nombre o correo…")} aria-label={tr("Buscar usuarios")} className="w-64" />
        <Select aria-label={tr("Rol")} value={role} onChange={(e) => setRole(e.target.value)} className="h-9 w-44 text-xs">
          <option value="">{tr("Todos los roles")}</option>
          {roles.map((r) => (
            <option key={r.code} value={r.code}>
              {r.name}
            </option>
          ))}
          <option value="_sin">{tr("Sin rol")}</option>
        </Select>
        <Select aria-label={tr("Equipo")} value={team} onChange={(e) => setTeam(e.target.value)} className="h-9 w-44 text-xs">
          <option value="">{tr("Todos los equipos")}</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
        <SegmentedControl label={tr("Tipo de cuenta")} size="sm" value={kind} onChange={setKind} options={[{ value: "todas", label: "Todas" }, { value: "reales", label: "Reales" }, { value: "prueba", label: "Prueba" }]} />
        <SegmentedControl label={tr("Estado")} size="sm" value={status} onChange={setStatus} options={[{ value: "activos", label: "Activos" }, { value: "inactivos", label: "Inactivos" }, { value: "todos", label: "Todos" }]} />
        <span className="ml-auto text-xs tabular-nums text-(--ink-muted)">{visible.length} de {byStatus.length}</span>
      </div>

      <Table>
        <THead>
          <tr>
            <TH>{tr("Persona")}</TH>
            <TH>{tr("Rol")}</TH>
            <TH>{tr("Equipos")}</TH>
            <TH>{tr("Último acceso")}</TH>
            <TH>{tr("Estado")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((u) => {
            const d = daysAgo(u.lastSignIn);
            return (
              <TR key={u.id}>
                <TD>
                  <ScopedLink href={`/admin/usuarios/${u.id}`} className="group flex items-center gap-3">
                    <Avatar name={u.name} size={34} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 font-medium text-(--ink) group-hover:underline">
                        {u.name}
                        {!u.isTest && (
                          <span
                            className={u.mfa ? "rounded-full border border-ok/30 bg-ok/10 px-1.5 py-px text-[10px] font-medium text-ok" : "rounded-full border border-(--border-card) px-1.5 py-px text-[10px] font-medium text-(--ink-muted)"}
                            title={u.mfa ? tr("Verificación en dos pasos activada") : tr("Sin verificación en dos pasos")}
                          >
                            {u.mfa ? tr("2 pasos") : tr("Sin 2 pasos")}
                          </span>
                        )}
                        {u.isTest && <span className="rounded-full border border-warning/30 bg-warning/10 px-1.5 py-px text-[10px] font-medium text-warning no-underline">{tr("Prueba")}</span>}
                      </span>
                      <span className="block text-xs text-(--ink-muted)">{u.email}</span>
                    </span>
                  </ScopedLink>
                </TD>
                <TD>
                  <span className="flex flex-wrap gap-1">
                    {u.roles.length ? (
                      u.roles.map((r) => (
                        <span
                          key={r.code}
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{ backgroundColor: `color-mix(in srgb, ${roleColor(r.code)} 13%, white)`, color: `color-mix(in srgb, ${roleColor(r.code)} 85%, black)` }}
                        >
                          {r.name}
                        </span>
                      ))
                    ) : (
                      <span className="rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger">{tr("Sin rol")}</span>
                    )}
                  </span>
                </TD>
                <TD>
                  <span className="flex flex-wrap gap-1">
                    {u.teams.length ? (
                      u.teams.map((id) => {
                        const t = teamBy.get(id);
                        return t ? (
                          <span key={id} className="flex items-center gap-1 rounded-full bg-(--surface-subtle) px-2 py-0.5 text-[11px] text-(--ink)">
                            <span className="size-1.5 rounded-full" style={{ backgroundColor: t.color }} />
                            {t.name}
                          </span>
                        ) : null;
                      })
                    ) : (
                      <span className="text-xs text-(--ink-muted)">—</span>
                    )}
                  </span>
                </TD>
                <TD className="whitespace-nowrap text-sm">
                  {u.lastSignIn ? (
                    <>
                      {d === 0 ? tr("Hoy") : d === 1 ? tr("Ayer") : tr("Hace {d} días", { d: d ?? 0 })}
                      <span className="block text-xs text-(--ink-muted)">{dateFmt.format(new Date(u.lastSignIn))}</span>
                    </>
                  ) : (
                    <span className="text-(--ink-muted)">{tr("Nunca ha entrado")}</span>
                  )}
                </TD>
                <TD>
                  <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", u.active ? "text-ok" : "text-(--ink-muted)")}>
                    <span className={cn("size-1.5 rounded-full", u.active ? "bg-ok" : "bg-(--ink-muted)")} />
                    {u.active ? "Activo" : "Inactivo"}
                  </span>
                </TD>
              </TR>
            );
          })}
          {!visible.length && <EmptyRow colSpan={5}>{tr("Nadie coincide con los filtros.")}</EmptyRow>}
        </tbody>
      </Table>
    </div>
  );
}
