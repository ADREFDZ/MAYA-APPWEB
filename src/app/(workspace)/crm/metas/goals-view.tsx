"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { Avatar, Button, DataTable, EmptyState, Input, PageHeader, buttonClasses, cn, useToast, type DataColumn } from "@/components/ui";
import { useLocale, useTr } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";
import { CRM_PAGES } from "@/lib/i18n/phrases/crm-pages";
import { formatMoney } from "@/lib/crm/config";
import { GOAL_KEYS, monthElapsed, progressOf, shiftMonth, type Actuals, type GoalKey, type GoalRow, type Progress } from "@/lib/crm/goals";
import { copyGoals, saveGoal } from "./actions";

export type SellerGoal = { id: string; name: string; goal: GoalRow | null; actual: Actuals };

const LABEL: Record<GoalKey, string> = { sold_mxn: "Vendido", quotes_sent: "Cotizaciones enviadas", leads_attended: "Leads atendidos" };
const fmt = (k: GoalKey, v: number | null) => (v === null ? "—" : k === "sold_mxn" ? formatMoney(v) : String(Math.round(v)));

type Values = Record<GoalKey, string>;
const parse = (s: string) => {
  const clean = s.replace(/[$,\s]/g, "");
  return clean === "" ? null : Number(clean);
};

/**
 * Metas con el molde «Lista» (ADR-114): mes arriba (anterior / siguiente / este mes) y «Copiar metas del mes
 * anterior»; una fila por vendedor con la meta de cada dato (se escribe en la casilla y se guarda al salir) y su
 * barra de avance. En celular, una tarjeta por vendedor.
 */
export function GoalsView({ month, today, rows }: { month: string; today: string; rows: SellerGoal[] }) {
  const tr = useTr(CRM_PAGES);
  const locale = useLocale();
  const toast = useToast();
  const [copying, startCopy] = useTransition();
  const [, startSave] = useTransition();
  const elapsed = monthElapsed(month, today);
  const prev = shiftMonth(month, -1);
  const title = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(INTL_LOCALE[locale], { month: "long", year: "numeric", timeZone: "UTC" });
  const anyGoal = rows.some((r) => r.goal);
  const init = (r: SellerGoal): Values => Object.fromEntries(GOAL_KEYS.map((k) => [k, r.goal?.[k] === null || r.goal?.[k] === undefined ? "" : String(Number(r.goal[k]))])) as Values;
  const [drafts, setDrafts] = useState<Record<string, Values>>(() => Object.fromEntries(rows.map((r) => [r.id, init(r)])));
  const [saved, setSaved] = useState<Record<string, Values>>(drafts);
  const [busy, setBusy] = useState<Set<string>>(new Set());

  // Tiempo real (LiveRefresh): si otra persona cambió una meta, se toma la nueva, salvo en la fila que se está editando.
  useEffect(() => {
    const fresh = Object.fromEntries(rows.map((r) => [r.id, init(r)]));
    setSaved((s) => Object.fromEntries(rows.map((r) => [r.id, busy.has(r.id) ? (s[r.id] ?? fresh[r.id]) : fresh[r.id]])));
    setDrafts((d) => Object.fromEntries(rows.map((r) => {
      const editing = d[r.id] && saved[r.id] && GOAL_KEYS.some((k) => d[r.id][k] !== saved[r.id][k]);
      return [r.id, editing || busy.has(r.id) ? d[r.id] : fresh[r.id]];
    })));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando llegan datos nuevos del servidor
  }, [rows]);

  const copy = () =>
    startCopy(async () => {
      const r = await copyGoals(prev, month);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(r.copied ? tr("Se copiaron {n} metas de {month}.", { n: String(r.copied), month: title(prev) }) : tr("No había metas nuevas que copiar."));
    });

  const commit = (id: string) => {
    const draft = drafts[id];
    const before = saved[id];
    if (GOAL_KEYS.every((k) => draft[k] === before[k])) return;
    const values = { sold_mxn: parse(draft.sold_mxn), quotes_sent: parse(draft.quotes_sent), leads_attended: parse(draft.leads_attended) };
    if (Object.values(values).some((v) => v !== null && (!Number.isFinite(v) || v < 0))) {
      setDrafts((d) => ({ ...d, [id]: before }));
      return void toast.error(tr("Escribe solo números positivos."));
    }
    setSaved((s) => ({ ...s, [id]: draft })); // al instante; se revierte si falla
    setBusy((b) => new Set(b).add(id));
    startSave(async () => {
      const r = await saveGoal(id, month, values);
      setBusy((b) => { const n = new Set(b); n.delete(id); return n; });
      if (!r.ok) {
        setSaved((s) => ({ ...s, [id]: before }));
        setDrafts((d) => ({ ...d, [id]: before }));
        toast.error(r.error);
      }
    });
  };

  const goalCell = (k: GoalKey, r: SellerGoal) => (
    <span className="block">
      <Input
        aria-label={`${tr(LABEL[k] as "Vendido")} · ${r.name}`}
        inputMode={k === "sold_mxn" ? "decimal" : "numeric"}
        placeholder={tr("Sin meta")}
        value={drafts[r.id]?.[k] ?? ""}
        onChange={(e) => setDrafts((d) => ({ ...d, [r.id]: { ...d[r.id], [k]: e.target.value } }))}
        onBlur={() => commit(r.id)}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        className="h-9 w-40 text-sm tabular-nums"
      />
      <ProgressBar k={k} p={progressOf(parse(saved[r.id]?.[k] ?? ""), r.actual[k], elapsed)} />
    </span>
  );

  const columns: DataColumn<SellerGoal>[] = [
    { key: "vendedor", header: tr("Vendedor"), card: "title", className: "min-w-44", cell: (r) => <span className="flex items-center gap-3"><Avatar name={r.name} size={32} className="max-md:hidden" /><span className="font-medium text-(--ink)">{r.name}</span></span> },
    ...GOAL_KEYS.map<DataColumn<SellerGoal>>((k, i) => ({ key: k, header: tr(LABEL[k] as "Vendido"), card: i === 0 ? "sub" : "meta", cell: (r) => goalCell(k, r) })),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={tr("Metas")}
        count={rows.length}
        lead={tr("Meta del mes por vendedor y su avance. Vendido: pedidos confirmados del mes, sin IVA, en pesos (lo mismo que el Tablero).")}
        actions={
          <Button variant="secondary" disabled={copying} onClick={copy}>
            {copying ? "…" : tr("Copiar metas de {month}", { month: title(prev) })}
          </Button>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/crm/metas?mes=${prev}`} className={buttonClasses({ variant: "secondary", size: "sm" })} aria-label={tr("Mes anterior")}>←</Link>
        <span className="min-w-40 text-center text-sm font-medium text-(--ink)">{title(month).replace(/^./, (c) => c.toUpperCase())}</span>
        <Link href={`/crm/metas?mes=${shiftMonth(month, 1)}`} className={buttonClasses({ variant: "secondary", size: "sm" })} aria-label={tr("Mes siguiente")}>→</Link>
        {month !== today.slice(0, 7) && <Link href="/crm/metas" className={buttonClasses({ variant: "ghost", size: "sm" })}>{tr("Este mes")}</Link>}
        {elapsed > 0 && elapsed < 1 && <span className="ml-auto text-xs text-(--ink-muted)">{tr("Va {pct}% del mes", { pct: String(Math.round(elapsed * 100)) })}</span>}
      </div>
      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(r) => r.id}
        rowClassName={(r) => cn(busy.has(r.id) && "opacity-70")}
        empty={<EmptyState title={tr("Sin vendedores")} description={tr("Asigna el rol de vendedor en Administración para capturar sus metas.")} />}
      />
      {!anyGoal && rows.length > 0 && <p className="text-xs text-(--ink-muted)">{tr("Escribe la meta en cada casilla; se guarda al salir de ella. Déjala vacía si ese dato no tiene meta.")}</p>}
    </div>
  );
}

const TONE: Record<Progress["status"], string> = {
  sin_meta: "bg-(--ink-muted)/30",
  cumplida: "bg-(--maya-status-ok)",
  en_ritmo: "bg-(--maya-status-info)",
  atrasada: "bg-(--maya-status-warning)",
};

function ProgressBar({ k, p }: { k: GoalKey; p: Progress }) {
  const tr = useTr(CRM_PAGES);
  const pct = p.pct === null ? 0 : Math.min(100, p.pct);
  const marker = p.goal && p.expected !== null ? Math.min(100, (p.expected / p.goal) * 100) : null;
  return (
    <div className="mt-2 w-40 space-y-1">
      <div className="relative h-1.5 overflow-hidden rounded-full bg-(--surface-subtle)">
        <div className={cn("h-full rounded-full transition-[width] duration-500", TONE[p.status])} style={{ width: `${pct}%` }} />
        {marker !== null && marker > 0 && marker < 100 && <span className="absolute top-0 h-full w-px bg-(--ink)/40" style={{ left: `${marker}%` }} aria-hidden />}
      </div>
      <p className="text-xs tabular-nums text-ink-muted">
        {p.goal === null ? (
          <>{tr("Lleva {v}", { v: fmt(k, p.actual) })}</>
        ) : (
          <>
            {fmt(k, p.actual)} · {Math.round(p.pct ?? 0)} %
            {p.status === "atrasada" && <span className="text-(--maya-status-warning)"> · {tr("atrasada")}</span>}
            {p.status === "cumplida" && <span className="text-(--maya-status-ok)"> · {tr("cumplida")}</span>}
          </>
        )}
      </p>
    </div>
  );
}
