"use client";

import { useMemo, useState, useTransition } from "react";
import { Badge, Button, HoldButton, PageHeader, SearchField, SegmentedControl, Switch, cn } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { stagesFor, type CrmKind } from "@/lib/crm/config";
import type { CrmOption, Seller } from "@/lib/crm/data";
import type { BoardLayout } from "@/lib/crm/layout";
import {
  ACTIONS,
  ACTIVITY_TYPES,
  OPERATORS,
  RECIPIENTS,
  TRIGGERS,
  WEEKDAYS,
  dateFields,
  describeRule,
  ruleFields,
  writableFields,
  type ActionType,
  type Condition,
  type Rule,
  type RuleAction,
  type RuleField,
  type RuleRow,
  type TriggerType,
} from "@/lib/crm/automations";
import { Modal } from "@/components/crm/board/stage-dialog";
import { deleteRule, duplicateRule, runRuleNow, saveRule, toggleRule } from "./actions";
import { useTr } from "@/lib/i18n/client";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import { intlLocale } from "@/lib/i18n/format";

export type RunRow = {
  id: string;
  rule_id: string | null;
  source: "programada" | "manual" | "evento";
  started_at: string;
  finished_at: string | null;
  affected: number;
  status: "ok" | "error";
  error: string | null;
  items: string[];
  triggered_by: string | null;
};

type Ctx = {
  names: Record<string, string>;
  sellers: Seller[];
  teams: { id: string; name: string }[];
  options: CrmOption[];
  layouts: Record<CrmKind, BoardLayout>;
};

const SOURCE: Record<RunRow["source"], string> = { programada: "Programada (diaria)", manual: "Manual", evento: "Al momento" };
const fmt = (d: string | null) => (d ? new Date(d).toLocaleString(intlLocale(), { dateStyle: "medium", timeStyle: "short" }) : "—");

/** Etiquetas legibles para frases (campo, valor y persona). */
function labelsFor(kind: CrmKind, ctx: Ctx) {
  const fields = ruleFields(kind, ctx.layouts[kind]);
  return {
    field: (k: string) => fields.find((f) => f.key === k)?.label ?? k,
    value: (field: string, v: string) => {
      const f = fields.find((x) => x.key === field);
      if (!f) return v;
      if (f.type === "stage") return stagesFor(kind).find((s) => s.code === v)?.label ?? v;
      if (f.type === "option") return ctx.options.find((o) => o.list === f.list && o.code === v)?.label ?? v;
      if (f.type === "owner") return ctx.names[v] ?? v;
      if (f.type === "bool") return v === "true" ? "Sí" : "No";
      return v;
    },
    person: (id?: string) => (id ? (ctx.names[id] ?? "una persona") : "una persona"),
    team: (id?: string) => (id ? `«${ctx.teams.find((t) => t.id === id)?.name ?? "equipo"}»` : "un equipo"),
  };
}

/** Plantillas listas (como el centro de recetas de Monday). */
const TEMPLATES: (Omit<Rule, "is_active"> & { hint: string })[] = [
  {
    kind: "lead",
    name: "Lead nuevo → avisar a gerencia",
    hint: "Gerencia se entera de cada lead que entra.",
    trigger_type: "registro_creado",
    trigger_config: {},
    conditions: [],
    actions: [{ type: "avisar", to: "gerencia", mensaje: "Nuevo lead: {nombre} ({codigo}), vendedor {vendedor}." }],
  },
  {
    kind: "lead",
    name: "Lead calificado → seguimiento en 3 días y aviso",
    hint: "Al calificar, agenda el siguiente paso.",
    trigger_type: "cambio_etapa",
    trigger_config: { to_stage: "calificado" },
    conditions: [],
    actions: [
      { type: "programar_seguimiento", days: 3 },
      { type: "avisar", to: "vendedor", mensaje: "{nombre} quedó calificado: pide la cotización." },
    ],
  },
  {
    kind: "lead",
    name: "Respondió → seguimiento en 7 días",
    hint: "Cuando registras una respuesta en un lead sin respuesta.",
    trigger_type: "actividad_registrada",
    trigger_config: { activity: "respuesta" },
    conditions: [{ field: "stage", op: "es", value: "contactado_sin_respuesta" }],
    actions: [{ type: "programar_seguimiento", days: 7 }],
  },
  {
    kind: "deal",
    name: "Deal de valor alto → avisar a gerencia",
    hint: "Cotizaciones grandes con atención de gerencia.",
    trigger_type: "cambio_etapa",
    trigger_config: { to_stage: "cotizacion_enviada" },
    conditions: [{ field: "value_mxn", op: "mayor", value: "500000" }],
    actions: [{ type: "avisar", to: "gerencia", mensaje: "Se envió una cotización alta: {nombre} ({codigo})." }],
  },
  {
    kind: "deal",
    name: "3 días antes del cierre estimado → recordar",
    hint: "Recordatorio previo a la fecha de cierre.",
    trigger_type: "fecha_llega",
    trigger_config: { column: "expected_close", offset_days: -3 },
    conditions: [{ field: "stage", op: "es", value: "en_negociacion" }],
    actions: [{ type: "avisar", to: "vendedor", mensaje: "En 3 días es el cierre estimado de {nombre}." }],
  },
  {
    kind: "deal",
    name: "Resumen semanal de negociaciones",
    hint: "Cada lunes, un aviso por cada deal en negociación.",
    trigger_type: "periodico",
    trigger_config: { frequency: "semanal", weekday: 1 },
    conditions: [{ field: "stage", op: "es", value: "en_negociacion" }],
    actions: [{ type: "avisar", to: "vendedor", mensaje: "Seguimiento semanal: {nombre} sigue en negociación." }],
  },
  {
    kind: "deal",
    name: "Deal ganado → fecha de cierre hoy",
    hint: "Llena la fecha de cierre automáticamente.",
    trigger_type: "cambio_etapa",
    trigger_config: { to_stage: "ganada" },
    conditions: [],
    actions: [{ type: "cambiar_campo", field: "expected_close", value: "__hoy__" }],
  },
];

export function AutomationsPanel({
  rules,
  runs,
  names,
  sellers,
  teams,
  options,
  layouts,
  loadError,
}: {
  rules: RuleRow[];
  runs: RunRow[];
  names: Record<string, string>;
  sellers: Seller[];
  teams: { id: string; name: string }[];
  options: CrmOption[];
  layouts: Record<CrmKind, BoardLayout>;
  loadError: string | null;
}) {
  const tr = useTr(ADMIN);
  const [tab, setTab] = useState<"lead" | "deal" | "plantillas" | "historial">("lead");
  const [editing, setEditing] = useState<Rule | null>(null);
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [pending, start] = useTransition();
  const toast = useToast();
  const ctx: Ctx = { names, sellers, teams, options, layouts };

  const byId = useMemo(() => Object.fromEntries(rules.map((r) => [r.id, r])), [rules]);
  const list = rules.filter((r) => r.kind === tab && (!query || r.name.toLowerCase().includes(query.toLowerCase())));
  const visibleRuns = runs.filter((r) => (historyFor ? r.rule_id === historyFor : r.affected > 0 || r.status === "error" || r.source !== "programada"));
  const lastScheduled = runs.find((r) => r.source === "programada");

  function run(fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) {
    start(async () => {
      const res = await fn();
      if (res.ok) {
        if (res.message) toast.ok(res.message);
      } else toast.error(res.error ?? "Error.");
    });
  }

  function blank(kind: CrmKind): Rule {
    return {
      kind,
      name: "",
      is_active: true,
      trigger_type: "cambio_etapa",
      trigger_config: {},
      conditions: [],
      actions: [{ type: "avisar", to: "vendedor", mensaje: "" }],
    };
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={tr("Administración")}
        title={tr("Automatizaciones")}
        description={
          <>
            Reglas «Cuando… y solo si… entonces…» para Leads y Deals. Las de tiempo y fecha corren todos los días a la 1:15 a. m.; las demás, al momento.
            {lastScheduled && <> Última ejecución diaria: {fmt(lastScheduled.started_at)}</>}
          </>
        }
        actions={
          <>
            <Button variant="secondary" disabled={pending} onClick={() => run(() => runRuleNow())}>
              {pending ? "Ejecutando…" : "Ejecutar programadas ahora"}
            </Button>
            <Button onClick={() => setEditing(blank(tab === "deal" ? "deal" : "lead"))}>{tr("Nueva automatización")}</Button>
          </>
        }
      />

      {loadError && <p className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">{loadError}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          label={tr("Secciones de automatizaciones")}
          value={tab}
          onChange={(k) => {
            setTab(k);
            if (k !== "historial") setHistoryFor(null);
          }}
          options={[
            { value: "lead", label: "Leads", count: rules.filter((a) => a.kind === "lead").length },
            { value: "deal", label: "Deals", count: rules.filter((a) => a.kind === "deal").length },
            { value: "plantillas", label: "Plantillas" },
            { value: "historial", label: "Historial" },
          ]}
        />
        {(tab === "lead" || tab === "deal") && <SearchField className="w-64" value={query} onChange={setQuery} placeholder={tr("Buscar automatización…")} label={tr("Buscar automatización")} />}
      </div>

      {(tab === "lead" || tab === "deal") && (
        <div className="space-y-3">
          {list.length === 0 && (
            <div className="rounded-(--radius-card) border border-dashed border-(--border-card) p-10 text-center">
              <p className="text-sm text-(--ink-muted)">{tr("Aún no hay automatizaciones aquí.")}</p>
              <Button variant="secondary" size="sm" className="mt-3" onClick={() => setTab("plantillas")}>
                {tr("Ver plantillas")}
              </Button>
            </div>
          )}
          {list.map((r) => (
            <RuleCard
              key={r.id}
              rule={r}
              ctx={ctx}
              pending={pending}
              onToggle={(v) => run(() => toggleRule(r.id, v))}
              onEdit={() => setEditing({ ...r })}
              onDuplicate={() => run(() => duplicateRule(r.id))}
              onRun={() => run(() => runRuleNow(r.id))}
              onHistory={() => {
                setHistoryFor(r.id);
                setTab("historial");
              }}
              onDelete={() => run(() => deleteRule(r.id))}
            />
          ))}
        </div>
      )}

      {tab === "plantillas" && (
        <div className="grid gap-3 md:grid-cols-2">
          {TEMPLATES.map((t) => {
            const d = describeRule(t, labelsFor(t.kind, ctx));
            return (
              <button
                key={t.name}
                type="button"
                onClick={() => setEditing({ ...t, is_active: true })}
                className="rounded-(--radius-nested) border border-(--border-card) bg-white p-5 text-left shadow-(--shadow-card) transition hover:-translate-y-0.5 hover:shadow-(--shadow-floating)"
              >
                <div className="flex items-center gap-2">
                  <Badge tone={t.kind === "lead" ? "info" : "inverse"} className="px-2 py-0 text-[10px]">
                    {t.kind === "lead" ? "Leads" : "Deals"}
                  </Badge>
                  <span className="text-sm font-medium text-(--ink)">{t.name}</span>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-(--ink)">
                  <Sentence d={d} />
                </p>
                <p className="mt-2 text-xs text-(--ink-muted)">{t.hint} · Usar plantilla →</p>
              </button>
            );
          })}
        </div>
      )}

      {tab === "historial" && (
        <section className="overflow-hidden rounded-(--radius-nested) border border-(--border-card) bg-white shadow-(--shadow-card)">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--border-card) px-5 py-3">
            <h2 className="text-sm font-medium text-(--ink)">
              {historyFor ? tr("Historial de «{name}»", { name: byId[historyFor]?.name ?? "" }) : tr("Historial (ejecuciones con cambios, manuales o con error)")}
            </h2>
            {historyFor && (
              <Button size="sm" variant="ghost" onClick={() => setHistoryFor(null)}>
                {tr("Ver todo")}
              </Button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-(--surface-canvas) text-[10px] font-medium uppercase tracking-wider text-(--ink-muted)">
                <tr>
                  <th className="px-5 py-2.5">{tr("Fecha")}</th>
                  <th className="px-3 py-2.5">{tr("Automatización")}</th>
                  <th className="px-3 py-2.5">{tr("Origen")}</th>
                  <th className="px-3 py-2.5 text-right">{tr("Registros")}</th>
                  <th className="px-3 py-2.5">{tr("Detalle")}</th>
                  <th className="px-5 py-2.5">{tr("Resultado")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--border-card)">
                {visibleRuns.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-5 py-2.5 tabular-nums text-(--ink-muted)">{fmt(r.started_at)}</td>
                    <td className="px-3 py-2.5 text-(--ink)">{(r.rule_id && byId[r.rule_id]?.name) || "—"}</td>
                    <td className="px-3 py-2.5 text-(--ink-muted)">
                      {SOURCE[r.source]}
                      {r.triggered_by && names[r.triggered_by] ? ` · ${names[r.triggered_by]}` : ""}
                    </td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums text-(--ink)">{r.affected}</td>
                    <td className="max-w-[280px] truncate px-3 py-2.5 text-(--ink-muted)" title={r.items.join(", ")}>
                      {r.items.length ? r.items.join(", ") : "—"}
                    </td>
                    <td className="px-5 py-2.5">
                      {r.status === "ok" ? (
                        <Badge tone="ok" className="px-2 py-0 text-[10px]">{tr("Correcta")}</Badge>
                      ) : (
                        <span title={r.error ?? ""} className="inline-flex items-center gap-1.5">
                          <Badge tone="danger" className="px-2 py-0 text-[10px]">{tr("Error")}</Badge>
                          <span className="max-w-[200px] truncate text-[11px] text-danger">{r.error}</span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {visibleRuns.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-sm text-(--ink-muted)">
                      {tr("Todavía no hay ejecuciones que mostrar.")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {editing && (
        <RuleEditor
          value={editing}
          ctx={ctx}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            const kind = editing.kind;
            setEditing(null);
            toast.ok(msg);
            setTab(kind);
          }}
        />
      )}
    </div>
  );
}

function Sentence({ d }: { d: ReturnType<typeof describeRule> }) {
  const tr = useTr(ADMIN);
  const periodic = /^Cada/.test(d.when);
  return (
    <>
      {periodic ? (
        <span className="font-medium">{d.when}</span>
      ) : (
        <>
          <span className="font-medium">{tr("Cuando")}</span> {d.when.replace(/^Cuando /, "")}
        </>
      )}
      {d.conditions.length > 0 && (
        <>
          , <span className="font-medium">{tr("y solo si")}</span> {d.conditions.join(" y ")}
        </>
      )}
      , <span className="font-medium">entonces</span> {d.actions.join(", y ")}.
    </>
  );
}

function RuleCard({
  rule,
  ctx,
  pending,
  onToggle,
  onEdit,
  onDuplicate,
  onRun,
  onHistory,
  onDelete,
}: {
  rule: RuleRow;
  ctx: Ctx;
  pending: boolean;
  onToggle: (v: boolean) => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onRun: () => void;
  onHistory: () => void;
  onDelete: () => void;
}) {
  const tr = useTr(ADMIN);
  const scheduled = TRIGGERS.find((t) => t.code === rule.trigger_type)?.scheduled;
  const d = describeRule(rule, labelsFor(rule.kind, ctx));
  return (
    <article className={cn("rounded-(--radius-nested) border border-(--border-card) bg-white p-5 shadow-(--shadow-card) transition-opacity", !rule.is_active && "opacity-60")}>
      <div className="flex flex-wrap items-start gap-4">
        <Switch checked={rule.is_active} disabled={pending} onChange={onToggle} label={rule.is_active ? "Activa" : "Inactiva"} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium text-(--ink)">{rule.name}</h3>
            {rule.is_system && <Badge tone="inverse" className="px-2 py-0 text-[10px]">{tr("Regla de la propuesta")}</Badge>}
            <Badge tone="neutral" className="px-2 py-0 text-[10px]">{scheduled ? "Diaria" : "Al momento"}</Badge>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-(--ink)">
            <Sentence d={d} />
          </p>
          <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-(--ink-muted)">
            <div>
              <dt className="inline">{tr("Ejecuciones:")} </dt>
              <dd className="inline font-medium tabular-nums text-(--ink)">{rule.run_count}</dd>
            </div>
            <div>
              <dt className="inline">{tr("Registros afectados:")} </dt>
              <dd className="inline font-medium tabular-nums text-(--ink)">{rule.affected_total}</dd>
            </div>
            <div>
              <dt className="inline">{tr("Última vez:")} </dt>
              <dd className="inline text-(--ink)">
                {fmt(rule.last_run_at)}
                {rule.last_run_at && rule.last_affected !== null ? ` (${rule.last_affected})` : ""}
              </dd>
            </div>
            <div>
              <dt className="inline">{tr("Modificada:")} </dt>
              <dd className="inline text-(--ink)">
                {fmt(rule.updated_at)}
                {rule.updated_by && ctx.names[rule.updated_by] ? ` · ${ctx.names[rule.updated_by]}` : rule.is_system ? " · Sistema" : ""}
              </dd>
            </div>
          </dl>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="ghost" onClick={onHistory}>
            {tr("Historial")}
          </Button>
          {scheduled && (
            <Button size="sm" variant="ghost" disabled={pending} onClick={onRun}>
              {tr("Ejecutar")}
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={pending} onClick={onDuplicate}>
            {tr("Duplicar")}
          </Button>
          <Button size="sm" variant="secondary" onClick={onEdit}>
            {tr("Editar")}
          </Button>
          {!rule.is_system && (
            <HoldButton disabled={pending} onConfirm={onDelete} doneLabel={tr("Eliminada")}>
              {tr("Eliminar")}
            </HoldButton>
          )}
        </div>
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------
const ctl =
  "inline-flex h-9 rounded-xl border border-(--maya-border-soft) bg-white px-3 text-sm text-(--ink) outline-none focus:border-(--maya-neutral-black)/40 focus:ring-2 focus:ring-(--maya-neutral-black)/10";

function StageSelect({ kind, value, onChange, any, exclude }: { kind: CrmKind; value?: string; onChange: (v?: string) => void; any?: string; exclude?: string[] }) {
  const tr = useTr(ADMIN);
  return (
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value || undefined)} className={ctl} aria-label={tr("Etapa")}>
      <option value="">{any ?? "Elige etapa…"}</option>
      {stagesFor(kind)
        .filter((s) => !(kind === "lead" && s.code === "deal") && !exclude?.includes(s.code))
        .map((s) => (
          <option key={s.code} value={s.code}>
            {s.number} · {s.label}
          </option>
        ))}
    </select>
  );
}

/** Selector de valor según el tipo de columna. */
function ValueInput({
  field,
  kind,
  value,
  onChange,
  ctx,
  allowToday,
}: {
  field?: RuleField;
  kind: CrmKind;
  value?: string;
  onChange: (v: string) => void;
  ctx: Ctx;
  allowToday?: boolean;
}) {
  const tr = useTr(ADMIN);
  if (!field) return <input className={cn(ctl, "w-40")} disabled aria-label={tr("Valor")} />;
  const v = value ?? "";
  const sel = (opts: { value: string; label: string }[]) => (
    <select value={v} onChange={(e) => onChange(e.target.value)} className={ctl} aria-label={tr("Valor")}>
      <option value="">{tr("Elige…")}</option>
      {allowToday && <option value="__vacio__">{tr("(vacío)")}</option>}
      {opts.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  switch (field.type) {
    case "stage":
      return sel(stagesFor(kind).filter((s) => !(kind === "lead" && s.code === "deal")).map((s) => ({ value: s.code, label: s.label })));
    case "option":
      return sel(ctx.options.filter((o) => o.list === field.list && o.is_active).map((o) => ({ value: o.code, label: o.label })));
    case "owner":
      return sel(ctx.sellers.map((s) => ({ value: s.id, label: s.name })));
    case "bool":
      return sel([
        { value: "true", label: tr("Sí") },
        { value: "false", label: "No" },
      ]);
    case "dropdown":
      return sel((field.options ?? []).map((o) => ({ value: o, label: o })));
    case "rating":
      return sel([1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: "★".repeat(n) })));
    case "date":
      return (
        <span className="inline-flex items-center gap-2">
          {allowToday && (
            <select value={v === "__hoy__" || v === "__vacio__" ? v : "fecha"} onChange={(e) => onChange(e.target.value === "fecha" ? "" : e.target.value)} className={ctl} aria-label={tr("Tipo de fecha")}>
              <option value="__hoy__">hoy</option>
              <option value="fecha">{tr("una fecha")}</option>
              <option value="__vacio__">{tr("(vacío)")}</option>
            </select>
          )}
          {!(v === "__hoy__" || v === "__vacio__") && <input type="date" value={v} onChange={(e) => onChange(e.target.value)} className={ctl} aria-label={tr("Fecha")} />}
        </span>
      );
    default:
      return <input value={v} onChange={(e) => onChange(e.target.value)} className={cn(ctl, "w-44")} aria-label={tr("Valor")} placeholder={tr("Valor")} />;
  }
}

function RuleEditor({ value, ctx, onClose, onSaved }: { value: Rule; ctx: Ctx; onClose: () => void; onSaved: (msg: string) => void }) {
  const tr = useTr(ADMIN);
  const [r, setR] = useState<Rule>(value);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const t = r.trigger_config;
  const layout = ctx.layouts[r.kind];
  const fields = ruleFields(r.kind, layout);
  const writable = writableFields(r.kind, layout);
  const dates = dateFields(r.kind, layout);
  const isNew = !value.id;
  const scheduled = TRIGGERS.find((x) => x.code === r.trigger_type)?.scheduled;
  const setT = (p: Partial<Rule["trigger_config"]>) => setR((x) => ({ ...x, trigger_config: { ...x.trigger_config, ...p } }));
  const setCond = (i: number, p: Partial<Condition>) => setR((x) => ({ ...x, conditions: x.conditions.map((c, j) => (j === i ? { ...c, ...p } : c)) }));
  const setAction = (i: number, a: RuleAction) => setR((x) => ({ ...x, actions: x.actions.map((y, j) => (j === i ? a : y)) }));
  const d = describeRule(r, labelsFor(r.kind, ctx));

  function newAction(type: ActionType): RuleAction {
    switch (type) {
      case "avisar":
        return { type, to: "vendedor", mensaje: "" };
      case "mover_etapa":
        return { type, to_stage: "" };
      case "cambiar_campo":
        return { type, field: writable[0]?.key ?? "", value: "" };
      case "asignar":
        return { type, user_id: ctx.sellers[0]?.id ?? "" };
      case "asignar_rueda":
        return { type, team_id: ctx.teams[0]?.id ?? "" };
      case "programar_seguimiento":
        return { type, days: 7 };
      case "nota":
        return { type, texto: "" };
      case "convertir_deal":
        return { type, business_line: undefined };
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const clean: Rule = { ...r, name: r.name.trim() || `${d.when}${d.actions[0] ? ` → ${d.actions[0]}` : ""}`.slice(0, 120) };
    start(async () => {
      const res = await saveRule(clean);
      if (res.ok) onSaved(res.message ?? "Guardado.");
      else setError(res.error);
    });
  }

  const section = "space-y-3 rounded-(--radius-nested) border border-(--border-card) p-4";
  const legend = "px-1 text-xs font-medium uppercase tracking-wider text-(--ink-muted)";

  return (
    <Modal wide title={isNew ? tr("Nueva automatización") : tr("Editar automatización")} onClose={onClose}>
      <form onSubmit={submit} className="max-h-[72vh] space-y-4 overflow-y-auto pr-1">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1">
            <span className="mb-1.5 block text-xs font-medium text-(--ink-muted)">{tr("Nombre")}</span>
            <input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder={tr("Se genera solo si lo dejas vacío")} maxLength={120} className={cn(ctl, "w-full")} />
          </label>
          {isNew && (
            <div className="flex rounded-full bg-(--surface-subtle) p-1">
              {(["lead", "deal"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setR({ ...r, kind: k, trigger_config: {}, conditions: [], actions: [{ type: "avisar", to: "vendedor", mensaje: "" }] })}
                  className={cn("rounded-full px-4 py-1.5 text-xs font-medium", r.kind === k ? "bg-white text-(--ink) shadow-sm" : "text-(--ink-muted)")}
                >
                  {k === "lead" ? "Leads" : "Deals"}
                </button>
              ))}
            </div>
          )}
        </div>

        <fieldset className={section}>
          <legend className={legend}>{tr("Cuando")}</legend>
          <select
            value={r.trigger_type}
            onChange={(e) => setR({ ...r, trigger_type: e.target.value as TriggerType, trigger_config: e.target.value === "periodico" ? { frequency: "diario" } : {} })}
            className={cn(ctl, "w-full")}
            aria-label={tr("Disparador")}
          >
            {TRIGGERS.map((x) => (
              <option key={x.code} value={x.code}>
                {x.label}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-2 text-sm text-(--ink)">
            {r.trigger_type === "cambio_etapa" && (
              <>
                de
                <StageSelect kind={r.kind} value={t.from_stage} onChange={(v) => setT({ from_stage: v })} any="cualquier etapa" />
                a
                <StageSelect kind={r.kind} value={t.to_stage} onChange={(v) => setT({ to_stage: v })} any="cualquier etapa" />
              </>
            )}
            {r.trigger_type === "cambio_columna" && (
              <>
                la columna
                <select value={t.column ?? ""} onChange={(e) => setT({ column: e.target.value || undefined, to_value: undefined })} className={ctl} aria-label={tr("Columna")}>
                  <option value="">{tr("Elige…")}</option>
                  {fields
                    .filter((f) => f.key !== "stage" && f.type !== "file")
                    .map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                </select>
                cambia a
                <ValueInput field={fields.find((f) => f.key === t.column)} kind={r.kind} value={t.to_value} onChange={(v) => setT({ to_value: v || undefined })} ctx={ctx} />
                <span className="text-xs text-(--ink-muted)">{tr("(vacío = cualquier valor)")}</span>
              </>
            )}
            {r.trigger_type === "actividad_registrada" && (
              <>
                se registra
                <select value={t.activity ?? ""} onChange={(e) => setT({ activity: e.target.value as Rule["trigger_config"]["activity"] })} className={ctl} aria-label={tr("Actividad")}>
                  {ACTIVITY_TYPES.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </>
            )}
            {r.trigger_type === "tiempo_en_etapa" && (
              <>
                lleva
                <input type="number" min={0} max={365} value={t.days ?? 0} onChange={(e) => setT({ days: Number(e.target.value) })} className={cn(ctl, "w-20")} aria-label={tr("Días")} />
                días en
                <StageSelect kind={r.kind} value={t.stage} onChange={(v) => setT({ stage: v })} />
                {r.kind === "deal" && (
                  <select value={t.desde ?? "etapa"} onChange={(e) => setT({ desde: e.target.value as "etapa" | "cotizacion" })} className={ctl} aria-label={tr("Contar desde")}>
                    <option value="etapa">{tr("desde que entró a la etapa")}</option>
                    <option value="cotizacion">{tr("desde que se envió la cotización")}</option>
                  </select>
                )}
                <div className="flex w-full flex-wrap items-center gap-4 pt-1 text-xs">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={Boolean(t.min_intentos)} onChange={(e) => setT({ min_intentos: e.target.checked ? 3 : null })} className="accent-(--maya-neutral-black)" />
                    con al menos
                    <input
                      type="number"
                      min={1}
                      max={20}
                      disabled={!t.min_intentos}
                      value={t.min_intentos ?? 3}
                      onChange={(e) => setT({ min_intentos: Number(e.target.value) })}
                      className={cn(ctl, "h-8 w-16 text-xs disabled:opacity-40")}
                      aria-label={tr("Intentos mínimos")}
                    />
                    intentos de contacto
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={Boolean(t.sin_respuesta)} onChange={(e) => setT({ sin_respuesta: e.target.checked })} className="accent-(--maya-neutral-black)" />
                    y sin respuesta registrada
                  </label>
                </div>
              </>
            )}
            {r.trigger_type === "fecha_llega" && (
              <>
                <select
                  value={String(Math.sign(t.offset_days ?? 0))}
                  onChange={(e) => setT({ offset_days: Number(e.target.value) * Math.max(1, Math.abs(t.offset_days ?? 1)) })}
                  className={ctl}
                  aria-label={tr("Momento")}
                >
                  <option value="0">{tr("el mismo día de")}</option>
                  <option value="-1">{tr("días antes de")}</option>
                  <option value="1">{tr("días después de")}</option>
                </select>
                {(t.offset_days ?? 0) !== 0 && (
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={Math.abs(t.offset_days ?? 1)}
                    onChange={(e) => setT({ offset_days: Math.sign(t.offset_days ?? 1) * Math.max(1, Number(e.target.value)) })}
                    className={cn(ctl, "w-20")}
                    aria-label={tr("Días")}
                  />
                )}
                la fecha de
                <select value={t.column ?? ""} onChange={(e) => setT({ column: e.target.value || undefined })} className={ctl} aria-label={tr("Columna de fecha")}>
                  <option value="">{tr("Elige…")}</option>
                  {dates.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </>
            )}
            {r.trigger_type === "periodico" && (
              <>
                <select value={t.frequency ?? "diario"} onChange={(e) => setT({ frequency: e.target.value as "diario" | "semanal" | "mensual" })} className={ctl} aria-label={tr("Frecuencia")}>
                  <option value="diario">{tr("cada día")}</option>
                  <option value="semanal">{tr("cada semana")}</option>
                  <option value="mensual">{tr("cada mes")}</option>
                </select>
                {t.frequency === "semanal" && (
                  <select value={t.weekday ?? 1} onChange={(e) => setT({ weekday: Number(e.target.value) })} className={ctl} aria-label={tr("Día")}>
                    {WEEKDAYS.slice(1).map((w, i) => (
                      <option key={w} value={i + 1}>
                        el {w}
                      </option>
                    ))}
                  </select>
                )}
                {t.frequency === "mensual" && (
                  <>
                    el día
                    <input type="number" min={1} max={31} value={t.monthday ?? 1} onChange={(e) => setT({ monthday: Number(e.target.value) })} className={cn(ctl, "w-20")} aria-label={tr("Día del mes")} />
                  </>
                )}
                <span className="text-xs text-(--ink-muted)">{tr("(se aplica a cada registro que cumpla las condiciones)")}</span>
              </>
            )}
          </div>
          {scheduled && <p className="text-[11px] text-(--ink-muted)">{tr("Se revisa todos los días a la 1:15 a. m. Cada registro se procesa una sola vez por ocasión. Los leads ya convertidos en Deal no se tocan.")}</p>}
        </fieldset>

        <fieldset className={section}>
          <legend className={legend}>{tr("Y solo si (opcional)")}</legend>
          {r.conditions.length === 0 && <p className="text-xs text-(--ink-muted)">{tr("Sin condiciones: aplica a todos los registros.")}</p>}
          {r.conditions.map((c, i) => {
            const f = fields.find((x) => x.key === c.field);
            const op = OPERATORS.find((o) => o.code === c.op);
            return (
              <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                {i > 0 && <span className="text-xs font-medium text-(--ink-muted)">y</span>}
                <select value={c.field} onChange={(e) => setCond(i, { field: e.target.value, value: "" })} className={ctl} aria-label={tr("Columna")}>
                  {fields
                    .filter((x) => x.type !== "file")
                    .map((x) => (
                      <option key={x.key} value={x.key}>
                        {x.label}
                      </option>
                    ))}
                </select>
                <select value={c.op} onChange={(e) => setCond(i, { op: e.target.value as Condition["op"] })} className={ctl} aria-label={tr("Operador")}>
                  {OPERATORS.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.label}
                    </option>
                  ))}
                </select>
                {op?.needsValue && <ValueInput field={f} kind={r.kind} value={c.value} onChange={(v) => setCond(i, { value: v })} ctx={ctx} />}
                <button type="button" onClick={() => setR({ ...r, conditions: r.conditions.filter((_, j) => j !== i) })} className="ml-auto text-xs text-(--ink-muted) hover:text-danger" aria-label={tr("Quitar condición")}>
                  {tr("Quitar")}
                </button>
              </div>
            );
          })}
          {r.conditions.length < 10 && (
            <Button size="sm" variant="pill" onClick={() => setR({ ...r, conditions: [...r.conditions, { field: "stage", op: "es", value: "" }] })}>
              {tr("+ Agregar condición")}
            </Button>
          )}
        </fieldset>

        <fieldset className={section}>
          <legend className={legend}>{tr("Entonces")}</legend>
          {r.actions.map((a, i) => (
            <div key={i} className="space-y-2 rounded-xl bg-(--surface-canvas) p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-xs font-medium text-(--ink-muted)">{i + 1}.</span>
                <select value={a.type} onChange={(e) => setAction(i, newAction(e.target.value as ActionType))} className={ctl} aria-label={tr("Acción")}>
                  {ACTIONS.filter((x) => x.code !== "convertir_deal" || r.kind === "lead").map((x) => (
                    <option key={x.code} value={x.code}>
                      {x.label}
                    </option>
                  ))}
                </select>
                {a.type === "avisar" && (
                  <>
                    <select value={a.to} onChange={(e) => setAction(i, { ...a, to: e.target.value as typeof a.to })} className={ctl} aria-label={tr("A quién")}>
                      {RECIPIENTS.map((x) => (
                        <option key={x.code} value={x.code}>
                          {x.label}
                        </option>
                      ))}
                    </select>
                    {a.to === "equipo" && (
                      <select value={a.team_id ?? ""} onChange={(e) => setAction(i, { ...a, team_id: e.target.value || undefined })} className={ctl} aria-label={tr("Equipo")}>
                        <option value="">{tr("Elige…")}</option>
                        {ctx.teams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    )}
                    {a.to === "usuario" && (
                      <select value={a.user_id ?? ""} onChange={(e) => setAction(i, { ...a, user_id: e.target.value || undefined })} className={ctl} aria-label={tr("Persona")}>
                        <option value="">{tr("Elige…")}</option>
                        {Object.entries(ctx.names).map(([id, n]) => (
                          <option key={id} value={id}>
                            {n}
                          </option>
                        ))}
                      </select>
                    )}
                  </>
                )}
                {a.type === "mover_etapa" && (
                  <StageSelect kind={r.kind} value={a.to_stage || undefined} onChange={(v) => setAction(i, { ...a, to_stage: v ?? "" })} exclude={t.stage ? [t.stage] : []} />
                )}
                {a.type === "mover_etapa" && (a.to_stage === "no_calificado" || a.to_stage === "perdida") && (
                  <>
                    con motivo
                    <select value={a.motivo ?? "sin_respuesta"} onChange={(e) => setAction(i, { ...a, motivo: e.target.value })} className={ctl} aria-label={tr("Motivo")}>
                      {ctx.options
                        .filter((o) => o.list === (r.kind === "lead" ? "motivo_no_calificado" : "motivo_perdida") && o.is_active)
                        .map((o) => (
                          <option key={o.code} value={o.code}>
                            {o.label}
                          </option>
                        ))}
                    </select>
                  </>
                )}
                {a.type === "cambiar_campo" && (
                  <>
                    <select value={a.field} onChange={(e) => setAction(i, { ...a, field: e.target.value, value: "" })} className={ctl} aria-label={tr("Columna")}>
                      {writable
                        .filter((f) => f.type !== "file")
                        .map((f) => (
                          <option key={f.key} value={f.key}>
                            {f.label}
                          </option>
                        ))}
                    </select>
                    a
                    <ValueInput field={writable.find((f) => f.key === a.field)} kind={r.kind} value={a.value} onChange={(v) => setAction(i, { ...a, value: v })} ctx={ctx} allowToday />
                  </>
                )}
                {a.type === "asignar" && (
                  <select value={a.user_id} onChange={(e) => setAction(i, { ...a, user_id: e.target.value })} className={ctl} aria-label={tr("Vendedor")}>
                    {ctx.sellers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
                {a.type === "asignar_rueda" && (
                  <select value={a.team_id} onChange={(e) => setAction(i, { ...a, team_id: e.target.value })} className={ctl} aria-label={tr("Equipo")}>
                    <option value="">{tr("Elige el equipo…")}</option>
                    {ctx.teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                )}
                {a.type === "programar_seguimiento" && (
                  <>
                    en
                    <input type="number" min={0} max={365} value={a.days} onChange={(e) => setAction(i, { ...a, days: Number(e.target.value) })} className={cn(ctl, "w-20")} aria-label={tr("Días")} />
                    días
                  </>
                )}
                {a.type === "convertir_deal" && (
                  <select value={a.business_line ?? ""} onChange={(e) => setAction(i, { ...a, business_line: e.target.value || undefined })} className={ctl} aria-label={tr("Línea")}>
                    <option value="">{tr("sin línea de negocio")}</option>
                    {ctx.options
                      .filter((o) => o.list === "linea_negocio" && o.is_active)
                      .map((o) => (
                        <option key={o.code} value={o.code}>
                          {o.label}
                        </option>
                      ))}
                  </select>
                )}
                {r.actions.length > 1 && (
                  <button type="button" onClick={() => setR({ ...r, actions: r.actions.filter((_, j) => j !== i) })} className="ml-auto text-xs text-(--ink-muted) hover:text-danger">
                    {tr("Quitar")}
                  </button>
                )}
              </div>
              {a.type === "avisar" && (
                <textarea
                  value={a.mensaje ?? ""}
                  onChange={(e) => setAction(i, { ...a, mensaje: e.target.value })}
                  maxLength={300}
                  rows={2}
                  placeholder="Mensaje. Puedes usar {nombre}, {codigo}, {etapa} y {vendedor}."
                  className={cn(ctl, "h-auto w-full py-2")}
                />
              )}
              {a.type === "nota" && (
                <textarea value={a.texto} onChange={(e) => setAction(i, { ...a, texto: e.target.value })} maxLength={500} rows={2} placeholder={tr("Texto de la nota")} className={cn(ctl, "h-auto w-full py-2")} />
              )}
            </div>
          ))}
          {r.actions.length < 10 && (
            <Button size="sm" variant="pill" onClick={() => setR({ ...r, actions: [...r.actions, newAction("avisar")] })}>
              {tr("+ Agregar acción")}
            </Button>
          )}
        </fieldset>

        <p className="rounded-xl bg-(--surface-canvas) px-4 py-3 text-sm leading-relaxed text-(--ink)">
          <Sentence d={d} />
        </p>

        {error && <p className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">{error}</p>}
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-sm text-(--ink)">
            <input type="checkbox" checked={r.is_active} onChange={(e) => setR({ ...r, is_active: e.target.checked })} className="accent-(--maya-neutral-black)" />
            {tr("Activa")}
          </label>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              {tr("Cancelar")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Guardando…" : tr("Guardar")}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
