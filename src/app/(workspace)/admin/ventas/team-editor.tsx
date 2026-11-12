"use client";

import { useMemo, useState, useTransition } from "react";
import { EmptyState, SearchField, SegmentedControl, Switch, cn } from "@/components/ui";
import { Avatar } from "@/components/ui/display";
import { useToast } from "@/components/ui/toast";
import { setTeamMember } from "./actions";

export type TeamPerson = { id: string; name: string; email: string; roles: string[]; inTeam: boolean; region: string | null };

const REGIONS = [
  { value: "", label: "Sin región" },
  { value: "centro", label: "Centro" },
  { value: "norte", label: "Norte" },
  { value: "occidente", label: "Occidente" },
  { value: "bajio", label: "Bajío" },
  { value: "sureste", label: "Sureste" },
];

export function TeamEditor({ people: initial }: { people: TeamPerson[] }) {
  const [people, setPeople] = useState(initial);
  const [tab, setTab] = useState<"team" | "all">("team");
  const [q, setQ] = useState("");
  const [, start] = useTransition();
  const toast = useToast();

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return people.filter((p) => (tab === "all" || p.inTeam) && (!s || `${p.name} ${p.email} ${p.roles.join(" ")}`.toLowerCase().includes(s)));
  }, [people, tab, q]);
  const count = people.filter((p) => p.inTeam).length;

  function save(p: TeamPerson, patch: Partial<TeamPerson>) {
    const next = { ...p, ...patch };
    setPeople((prev) => prev.map((x) => (x.id === p.id ? next : x)));
    start(async () => {
      const res = await setTeamMember({ userId: p.id, inTeam: next.inTeam, region: next.region });
      if (!res.ok) {
        setPeople((prev) => prev.map((x) => (x.id === p.id ? p : x)));
        toast.error(res.error);
      } else if (patch.inTeam !== undefined) toast.ok(next.inTeam ? `${p.name} ya aparece como vendedor.` : `${p.name} ya no aparece como vendedor.`);
    });
  }

  return (
    <section className="rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)">
      <header className="flex flex-wrap items-center gap-3 border-b border-(--border-card) px-5 py-4">
        <SegmentedControl
          label="Mostrar"
          value={tab}
          onChange={setTab}
          options={[
            { value: "team", label: "En el equipo", count },
            { value: "all", label: "Todas las personas", count: people.length },
          ]}
        />
        <SearchField className="ml-auto w-64" value={q} onChange={setQ} label="Buscar persona" placeholder="Buscar persona…" />
      </header>
      {list.length === 0 ? (
        <EmptyState title={tab === "team" ? "Nadie en el equipo todavía" : "Sin resultados"} description={tab === "team" ? "Ve a «Todas las personas» y activa a quienes venden." : undefined} />
      ) : (
        <ul className="divide-y divide-(--border-card)">
          {list.map((p, i) => (
            <li key={p.id} className="maya-stagger flex flex-wrap items-center gap-4 px-5 py-3" style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}>
              <Avatar name={p.name} size={36} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-(--ink)">{p.name}</p>
                <p className="truncate text-xs text-(--ink-muted)">
                  {p.email}
                  {p.roles.length ? ` · ${p.roles.join(", ")}` : ""}
                </p>
              </div>
              <select
                value={p.region ?? ""}
                disabled={!p.inTeam}
                onChange={(e) => save(p, { region: e.target.value || null })}
                aria-label={`Región de ${p.name}`}
                className={cn("h-9 rounded-full border border-(--border-card) bg-white px-3 text-xs text-(--ink) outline-none disabled:opacity-40")}
              >
                {REGIONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <span className="w-20 text-right text-[11px] text-(--ink-muted)">{p.inTeam ? "Vendedor" : "No vende"}</span>
                <Switch checked={p.inTeam} onChange={(v) => save(p, { inTeam: v })} label={`${p.name} en el equipo de ventas`} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
