"use client";

import { useMemo, useState } from "react";
import { Avatar } from "@/components/ui/display";
import { Badge, EmptyRow, Field, SearchInput, SegmentedControl, Select, Switch, Table, TD, TH, THead, TR } from "@/components/ui";
import { ScopedLink } from "@/components/layout/scoped-link";

export type UserRow = {
  id: string;
  email: string;
  name: string;
  jobTitle: string | null;
  active: boolean;
  branchId: string | null;
  branch: string | null;
  roles: { code: string; name: string }[];
  lastSignIn: string | null;
};

const dateFmt = new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
const daysAgo = (iso: string | null) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);

export function UsersView({ rows, branches, roles }: { rows: UserRow[]; branches: { id: string; code: string; name: string }[]; roles: { code: string; name: string }[] }) {
  const [q, setQ] = useState("");
  const [branch, setBranch] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState<"activos" | "inactivos" | "todos">("activos");
  const [group, setGroup] = useState(false);

  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((u) => {
      if (status === "activos" && !u.active) return false;
      if (status === "inactivos" && u.active) return false;
      if (branch && u.branchId !== branch) return false;
      if (role && !u.roles.some((r) => r.code === role)) return false;
      return !t || [u.name, u.email, u.jobTitle].some((v) => v?.toLowerCase().includes(t));
    });
  }, [rows, q, branch, role, status]);

  const active = rows.filter((u) => u.active);
  const recent = active.filter((u) => (daysAgo(u.lastSignIn) ?? 999) <= 30).length;
  const noRole = active.filter((u) => !u.roles.length).length;

  const groups = group
    ? [...new Set(visible.flatMap((u) => (u.roles.length ? u.roles.map((r) => r.name) : ["Sin rol"])))].sort().map((g) => ({ g, list: visible.filter((u) => (u.roles.length ? u.roles.some((r) => r.name === g) : g === "Sin rol")) }))
    : [{ g: "", list: visible }];

  return (
    <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
      <aside className="space-y-3 lg:sticky lg:top-0 lg:self-start">
        <Field label="Buscar" htmlFor="u-q"><SearchInput id="u-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre o correo…" aria-label="Buscar usuarios" /></Field>
        <Field label="Ubicación" htmlFor="u-branch">
          <Select id="u-branch" value={branch} onChange={(e) => setBranch(e.target.value)}>
            <option value="">Todas las ubicaciones</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
          </Select>
        </Field>
        <Field label="Rol" htmlFor="u-role">
          <Select id="u-role" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">Todos los roles</option>
            {roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
          </Select>
        </Field>
        <SegmentedControl label="Estado" size="sm" value={status} onChange={setStatus} options={[{ value: "activos", label: "Activos" }, { value: "inactivos", label: "Inactivos" }, { value: "todos", label: "Todos" }]} />
        <label className="flex items-center gap-2 text-sm text-(--ink)">
          <Switch size="sm" checked={group} onChange={setGroup} label="Agrupar por rol" /> Agrupar por rol
        </label>
        <p className="text-xs text-(--ink-muted)">Las cuentas de acceso se crean en Supabase (Authentication → Users → Add user); aquí se asignan rol, ubicación y estado.</p>
      </aside>

      <section className="min-w-0 space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {[["Usuarios activos", active.length], ["Entraron en 30 días", recent], ["Sin rol", noRole]].map(([l, n]) => (
            <div key={l as string} className="rounded-2xl border border-(--border-card) bg-white p-4 shadow-(--shadow-card)">
              <p className="text-xs text-(--ink-muted)">{l}</p>
              <p className="text-2xl font-semibold tabular-nums text-(--ink)">{n}</p>
            </div>
          ))}
        </div>
        <Table>
          <THead>
            <tr>
              <TH>Nombre</TH>
              <TH>Último acceso</TH>
              <TH>Rol</TH>
              <TH>Ubicación</TH>
              <TH>Estado</TH>
            </tr>
          </THead>
          <tbody>
            {groups.map(({ g, list }) => [
              g ? <tr key={`g-${g}`}><td colSpan={5} className="bg-(--surface-subtle) px-4 py-1.5 text-xs font-medium text-(--ink-muted)">{g} · {list.length}</td></tr> : null,
              ...list.map((u) => {
                const d = daysAgo(u.lastSignIn);
                return (
                  <TR key={`${g}-${u.id}`}>
                    <TD>
                      <ScopedLink href={`/admin/usuarios/${u.id}`} className="flex items-center gap-3 hover:underline">
                        <Avatar name={u.name} size={32} />
                        <span className="min-w-0">
                          <span className="block font-medium text-(--ink)">{u.name}</span>
                          <span className="block text-xs text-(--ink-muted)">{u.email}</span>
                        </span>
                      </ScopedLink>
                    </TD>
                    <TD className="whitespace-nowrap text-sm">{u.lastSignIn ? <>{d === 0 ? "Hoy" : `Hace ${d} d`}<span className="block text-xs text-(--ink-muted)">{dateFmt.format(new Date(u.lastSignIn))}</span></> : <span className="text-(--ink-muted)">Nunca</span>}</TD>
                    <TD className="text-sm">{u.roles.length ? u.roles.map((r) => r.name).join(", ") : <Badge tone="warning">Sin rol</Badge>}</TD>
                    <TD className="text-sm">{u.branch ?? "—"}</TD>
                    <TD>{u.active ? <Badge tone="ok">Activo</Badge> : <Badge>Inactivo</Badge>}</TD>
                  </TR>
                );
              }),
            ])}
            {!visible.length && <EmptyRow colSpan={5}>Nadie coincide con los filtros.</EmptyRow>}
          </tbody>
        </Table>
      </section>
    </div>
  );
}
