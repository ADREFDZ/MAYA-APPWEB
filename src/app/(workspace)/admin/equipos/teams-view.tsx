"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Badge, Button, cn, DataTable, EmptyState, Field, HoldButton, Input, PageHeader, SearchInput, Select, Textarea, useToast } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { Avatar, AvatarGroup } from "@/components/ui/display";
import { Drawer } from "@/components/ui/overlay";
import { TEAM_COLORS, TEAM_REGIONS } from "@/lib/crm/teams";
import { createTeam, deleteTeam, setMember, setRegion, updateTeam } from "./actions";
import { useTr } from "@/lib/i18n/client";
import { ADMIN } from "@/lib/i18n/phrases/admin";

export type Person = { id: string; name: string; email: string; roles: string[]; region: string | null; isTest: boolean };
export type Team = { id: string; code: string | null; name: string; description: string | null; color: string; leader_id: string | null; is_system: boolean; members: string[] };

/** Equipos con el molde «Lista» (ADR-114): uno por renglón con sus integrantes y líder; al abrirlo se edita en un panel. */
export function TeamsView({ teams: initial, people, missing }: { teams: Team[]; people: Person[]; missing: boolean }) {
  const tr = useTr(ADMIN);
  const [teams, setTeams] = useState(initial);
  useEffect(() => setTeams(initial), [initial]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const open = teams.find((t) => t.id === openId) ?? null;

  return (
    <div className="space-y-4">
      <PageHeader
        title={tr("Equipos")}
        count={teams.length}
        lead={tr("Grupos de personas para filtrar, avisar y asignar en rueda.")}
        description={tr("Agrupa a las personas para filtrar y para las automatizaciones («avisar a un equipo», «asignar en rueda dentro de un equipo»). El equipo Vendedores define quién aparece en «Persona», en los filtros y al asignar leads.")}
        actions={<Button onClick={() => setCreating(true)}><Icon name="plus" className="size-4" />{tr("Nuevo equipo")}</Button>}
      />

      {missing && <Alert tone="warning">{tr("Falta correr la migración de equipos en Supabase (20261202120000_crm_equipos.sql).")}</Alert>}

      <DataTable
        rows={teams}
        rowKey={(t) => t.id}
        onRowClick={(t) => setOpenId(t.id)}
        columns={[
          {
            key: "equipo",
            header: tr("Equipo"),
            card: "title",
            className: "min-w-56",
            cell: (t) => (
              <span className="flex min-w-0 items-center gap-3">
                <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: t.color }} aria-hidden />
                <span className="block min-w-0">
                  <span className="flex flex-wrap items-center gap-2 font-medium text-(--ink)">
                    {t.name}
                    {t.is_system && <Badge tone="neutral">{tr("Del sistema")}</Badge>}
                  </span>
                  <span className="block truncate text-xs text-(--ink-muted)">{t.description || tr("Sin descripción")}</span>
                </span>
              </span>
            ),
          },
          {
            key: "integrantes",
            header: tr("Integrantes"),
            card: "sub",
            cell: (t) => {
              const names = t.members.map((id) => byId.get(id)?.name ?? "?");
              return names.length ? (
                <span className="flex items-center gap-2"><AvatarGroup names={names} max={6} size={28} /><span className="text-xs tabular-nums text-(--ink-muted)">{names.length}</span></span>
              ) : (
                <span className="text-xs text-(--ink-muted)">{tr("Sin integrantes")}</span>
              );
            },
          },
          {
            key: "lider",
            header: tr("Líder"),
            card: "meta",
            cell: (t) => {
              const leader = t.leader_id ? byId.get(t.leader_id) : null;
              return leader ? <span className="flex items-center gap-2"><Avatar name={leader.name} size={24} />{leader.name}</span> : <span className="text-(--ink-muted)">—</span>;
            },
          },
        ]}
        empty={<EmptyState title={tr("Aún no hay equipos")} action={<Button size="sm" onClick={() => setCreating(true)}>{tr("Nuevo equipo")}</Button>} />}
      />

      {open && (
        <TeamDrawer
          key={open.id}
          team={open}
          people={people}
          onClose={() => setOpenId(null)}
          onChange={(next) => setTeams((prev) => (next ? prev.map((t) => (t.id === next.id ? next : t)) : prev.filter((t) => t.id !== open.id)))}
        />
      )}
      {creating && (
        <TeamDrawer
          team={{ id: "", code: null, name: "", description: "", color: TEAM_COLORS[(teams.length + 1) % TEAM_COLORS.length], leader_id: null, is_system: false, members: [] }}
          people={people}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setOpenId(id);
          }}
          onChange={() => {}}
        />
      )}
    </div>
  );
}

function TeamDrawer({
  team,
  people,
  onClose,
  onChange,
  onCreated,
}: {
  team: Team;
  people: Person[];
  onClose: () => void;
  onChange: (t: Team | null) => void;
  onCreated?: (id: string) => void;
}) {
  const tr = useTr(ADMIN);
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const isNew = !team.id;
  const [name, setName] = useState(team.name);
  const [description, setDescription] = useState(team.description ?? "");
  const [color, setColor] = useState(team.color);
  const [leader, setLeader] = useState(team.leader_id ?? "");
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const dirty = name !== team.name || description !== (team.description ?? "") || color !== team.color || leader !== (team.leader_id ?? "");
  const members = people.filter((p) => team.members.includes(p.id));
  const others = people.filter((p) => !team.members.includes(p.id) && (!q.trim() || `${p.name} ${p.email}`.toLowerCase().includes(q.trim().toLowerCase())));

  const save = () =>
    start(async () => {
      setError(null);
      const input = { name, description, color, leaderId: leader || null };
      if (isNew) {
        const r = await createTeam(input);
        if (!r.ok) return setError(r.error);
        toast.ok("Equipo creado.");
        router.refresh();
        onCreated?.(r.data!.id);
        return;
      }
      const r = await updateTeam(team.id, input);
      if (!r.ok) return setError(r.error);
      onChange({ ...team, name, description, color, leader_id: leader || null });
      toast.ok("Guardado.");
    });

  const toggle = (p: Person, inTeam: boolean) => {
    onChange({ ...team, members: inTeam ? [...team.members, p.id] : team.members.filter((id) => id !== p.id) });
    start(async () => {
      const r = await setMember(team.id, p.id, inTeam);
      if (!r.ok) {
        toast.error(r.error);
        onChange(team);
      }
    });
  };

  const remove = async () => {
    start(async () => {
      const r = await deleteTeam(team.id);
      if (!r.ok) return void toast.error(r.error);
      onChange(null);
      onClose();
      toast.ok("Equipo borrado.");
    });
  };

  return (
    <Drawer flush open onClose={onClose} title={isNew ? "Nuevo equipo" : team.name} width="max-w-lg">
      <div className="space-y-6 px-6 py-5">
        <section className="space-y-3">
          <Field label={tr("Nombre")} htmlFor="t-name">
            <Input id="t-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Ej. Proyectos Bajío")} autoFocus={isNew} />
          </Field>
          <Field label={tr("Descripción")} htmlFor="t-desc">
            <Textarea id="t-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={tr("Para qué sirve este equipo")} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr("Color")} htmlFor="t-color">
              <div id="t-color" className="flex flex-wrap gap-1.5 pt-1">
                {TEAM_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Color ${c}`}
                    aria-pressed={color === c}
                    onClick={() => setColor(c)}
                    className={cn("size-6 rounded-full transition-transform hover:scale-110", color === c && "ring-2 ring-(--ink) ring-offset-2")}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </Field>
            <Field label={tr("Líder")} htmlFor="t-leader">
              <Select id="t-leader" value={leader} onChange={(e) => setLeader(e.target.value)}>
                <option value="">{tr("Sin líder")}</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex items-center justify-between gap-2">
            {!isNew && !team.is_system ? (
              <HoldButton onConfirm={remove} disabled={pending} doneLabel={tr("Borrado")}>
                {tr("Mantén para borrar")}
              </HoldButton>
            ) : (
              <span />
            )}
            <Button size="sm" onClick={save} disabled={pending || (!isNew && !dirty) || name.trim().length < 2}>
              {isNew ? "Crear equipo" : tr("Guardar cambios")}
            </Button>
          </div>
        </section>

        {!isNew && (
          <>
            <section>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted)">Integrantes ({members.length})</h3>
              {members.length ? (
                <ul className="divide-y divide-(--border-card) overflow-hidden rounded-xl border border-(--border-card)">
                  {members.map((p) => (
                    <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                      <Avatar name={p.name} size={30} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 truncate text-sm font-medium text-(--ink)">
                          {p.name}
                          {p.isTest && <TestBadge />}
                        </span>
                        <span className="block truncate text-xs text-(--ink-muted)">{p.roles.join(", ") || "Sin rol"}</span>
                      </span>
                      {team.code === "vendedores" && (
                        <Select
                          aria-label={tr("Región de {name}", { name: p.name })}
                          defaultValue={p.region ?? ""}
                          onChange={(e) => start(async () => {
                            const r = await setRegion(p.id, e.target.value || null);
                            if (!r.ok) toast.error(r.error);
                          })}
                          className="h-8 w-32 text-xs"
                        >
                          <option value="">{tr("Sin región")}</option>
                          {TEAM_REGIONS.map((r) => (
                            <option key={r.code} value={r.code}>
                              {r.label}
                            </option>
                          ))}
                        </Select>
                      )}
                      <button type="button" onClick={() => toggle(p, false)} disabled={pending} title={tr("Quitar del equipo")} className="rounded-full px-2 py-1 text-xs text-(--ink-muted) hover:bg-danger/10 hover:text-danger">
                        {tr("Quitar")}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-xl border border-dashed border-(--border-card) px-3 py-4 text-center text-xs text-(--ink-muted)">{tr("Agrega personas desde la lista de abajo.")}</p>
              )}
            </section>
            <section>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Agregar personas")}</h3>
              <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar persona…")} aria-label={tr("Buscar persona")} />
              <ul className="mt-2 max-h-72 space-y-0.5 overflow-y-auto">
                {others.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => toggle(p, true)} disabled={pending} className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-(--surface-subtle)">
                      <Avatar name={p.name} size={26} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 truncate text-sm text-(--ink)">
                          {p.name}
                          {p.isTest && <TestBadge />}
                        </span>
                        <span className="block truncate text-xs text-(--ink-muted)">{p.roles.join(", ") || p.email}</span>
                      </span>
                      <span className="text-xs font-medium text-(--ink)">{tr("+ Agregar")}</span>
                    </button>
                  </li>
                ))}
                {!others.length && <li className="px-2 py-2 text-xs text-(--ink-muted)">{tr("Nadie más coincide.")}</li>}
              </ul>
            </section>
          </>
        )}
      </div>
    </Drawer>
  );
}

export function TestBadge() {
  const tr = useTr(ADMIN);
  return <span className="rounded-full border border-warning/30 bg-warning/10 px-1.5 py-px text-xs font-medium text-warning">{tr("Prueba")}</span>;
}
