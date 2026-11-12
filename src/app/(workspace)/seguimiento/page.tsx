import Link from "next/link";
import { Alert, Badge, PageHeader, Panel, PanelHeader, cn } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { formatDate, stageOf, type CrmKind } from "@/lib/crm/config";
import { loadPeople } from "@/lib/crm/data";
import { LiveRefresh } from "@/components/realtime/live-refresh";

export const metadata = { title: "Mi seguimiento" };

type AlertRow = {
  entity: CrmKind;
  id: string;
  code: string;
  name: string;
  owner_id: string | null;
  stage: string;
  severity: "vencido" | "hoy" | "regla" | "cadencia";
  title: string;
  due_date: string | null;
};

const GROUPS: { key: AlertRow["severity"]; title: string; hint: string; tone: "danger" | "warning" | "info" }[] = [
  { key: "vencido", title: "Seguimientos vencidos", hint: "La fecha de próximo seguimiento ya pasó.", tone: "danger" },
  { key: "regla", title: "Fuera de tiempo", hint: "Reglas de la propuesta: primer contacto en 2 días y cotización en 2 días hábiles.", tone: "danger" },
  { key: "cadencia", title: "Cadencia de cotizaciones sin respuesta", hint: "Día 7, 14, 30, 60 y 90 desde que se envió la cotización.", tone: "warning" },
  { key: "hoy", title: "Para hoy", hint: "Seguimientos programados para hoy.", tone: "info" },
];

export default async function SeguimientoPage({ searchParams }: { searchParams: Promise<{ vendedor?: string }> }) {
  const [{ vendedor }, user, supabase] = await Promise.all([searchParams, getCurrentUser(), createClient()]);
  const canSeeAll = user.permissions.has("crm.deals.read");
  const { sellers, names } = canSeeAll ? await loadPeople() : { sellers: [], names: {} as Record<string, string> };
  const owner = canSeeAll ? (vendedor && vendedor !== "todos" ? vendedor : null) : user.id;

  let q = supabase.from("crm_alerts").select("entity, id, code, name, owner_id, stage, severity, title, due_date").order("due_date");
  if (owner) q = q.eq("owner_id", owner);
  const { data, error } = await q;
  const rows = (data ?? []) as AlertRow[];
  const sellerName = (id: string | null) => (id ? (names[id] ?? "") : "");

  return (
    <div className="space-y-6">
      {/* Tiempo real: la lista se pone al día sola cuando alguien registra o mueve algo. */}
      <LiveRefresh topics={canSeeAll ? ["crm:lead:all", "crm:deal:all"] : [`crm:lead:owner:${user.id}`, `crm:deal:owner:${user.id}`]} />
      <PageHeader
        eyebrow="CRM"
        title={canSeeAll ? "Seguimiento del equipo" : "Mi seguimiento"}
        description="Lo que hay que atender hoy según las reglas de la propuesta. Al registrar un intento o una respuesta, la alerta desaparece."
        actions={
          canSeeAll ? (
            <form className="flex items-center gap-2">
              <select
                name="vendedor"
                defaultValue={vendedor ?? "todos"}
                aria-label="Vendedor"
                className="h-10 rounded-full border border-(--border-card) bg-white px-4 text-xs font-medium text-(--ink)"
              >
                <option value="todos">Todo el equipo</option>
                {sellers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="h-10 rounded-full bg-(--maya-neutral-black) px-4 text-xs font-medium !text-white">
                Ver
              </button>
            </form>
          ) : null
        }
      />

      {error && <Alert tone="danger">No se pudieron cargar las alertas.</Alert>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {GROUPS.map((g) => {
          const n = rows.filter((r) => r.severity === g.key).length;
          return (
            <a key={g.key} href={`#${g.key}`} className="rounded-(--radius-card) border border-(--border-card) bg-white p-4 shadow-(--shadow-card)">
              <p className="text-xs font-medium text-(--ink-muted)">{g.title}</p>
              <p className={cn("mt-1 text-2xl font-semibold tabular-nums", n ? (g.tone === "danger" ? "text-danger" : g.tone === "warning" ? "text-warning" : "text-(--ink)") : "text-(--ink-muted)/50")}>{n}</p>
            </a>
          );
        })}
      </div>

      {rows.length === 0 && !error && <Alert tone="ok">Todo al día. No hay seguimientos pendientes.</Alert>}

      {GROUPS.map((g) => {
        const list = rows.filter((r) => r.severity === g.key);
        if (!list.length) return null;
        return (
          <Panel key={g.key} id={g.key}>
            <PanelHeader title={`${g.title} (${list.length})`} actions={<span className="hidden text-xs text-(--ink-muted) sm:inline">{g.hint}</span>} />
            <ul className="divide-y divide-(--border-card)">
              {list.map((r, i) => (
                <li key={`${r.id}-${i}`}>
                  <Link
                    href={r.entity === "lead" ? `/leads?lead=${r.id}` : `/deals?deal=${r.id}`}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 px-6 py-3 hover:bg-(--surface-subtle)/40"
                  >
                    <Badge tone={r.entity === "lead" ? "info" : "inverse"} className="w-14 justify-center">
                      {r.entity === "lead" ? "Lead" : "Deal"}
                    </Badge>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-(--ink)">{r.name}</span>
                      <span className="block text-xs text-(--ink-muted)">
                        {r.title} · {stageOf(r.entity, r.stage)?.label}
                        {canSeeAll && r.owner_id ? ` · ${sellerName(r.owner_id)}` : ""}
                      </span>
                    </span>
                    <span className={cn("text-xs tabular-nums", g.tone === "danger" ? "font-semibold text-danger" : "text-(--ink-muted)")}>{formatDate(r.due_date)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        );
      })}
    </div>
  );
}
