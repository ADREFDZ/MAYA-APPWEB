"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Button, Card, EmptyState, Input, buttonClasses, cn, useToast } from "@/components/ui";
import { useLocale, useTr } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";
import { CRM_PAGES } from "@/lib/i18n/phrases/crm-pages";
import { formatMoney } from "@/lib/crm/config";
import { GOAL_KEYS, monthElapsed, progressOf, shiftMonth, type Actuals, type GoalKey, type GoalRow, type Progress } from "@/lib/crm/goals";
import { copyGoals, saveGoal } from "./actions";

export type SellerGoal = { id: string; name: string; goal: GoalRow | null; actual: Actuals };

const LABEL: Record<GoalKey, string> = { sold_mxn: "Vendido", quotes_sent: "Cotizaciones enviadas", leads_attended: "Leads atendidos" };
const fmt = (k: GoalKey, v: number | null) => (v === null ? "—" : k === "sold_mxn" ? formatMoney(v) : String(Math.round(v)));

export function GoalsView({ month, today, rows }: { month: string; today: string; rows: SellerGoal[] }) {
  const tr = useTr(CRM_PAGES);
  const locale = useLocale();
  const toast = useToast();
  const [copying, startCopy] = useTransition();
  const elapsed = monthElapsed(month, today);
  const prev = shiftMonth(month, -1);
  const title = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(INTL_LOCALE[locale], { month: "long", year: "numeric", timeZone: "UTC" });
  const anyGoal = rows.some((r) => r.goal);

  const copy = () =>
    startCopy(async () => {
      const r = await copyGoals(prev, month);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(r.copied ? tr("Se copiaron {n} metas de {month}.", { n: String(r.copied), month: title(prev) }) : tr("No había metas nuevas que copiar."));
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={`/crm/metas?mes=${prev}`} className={buttonClasses({ variant: "secondary", size: "sm" })} aria-label={tr("Mes anterior")}>←</Link>
          <span className="min-w-40 text-center text-sm font-medium text-ink">{title(month).replace(/^./, (c) => c.toUpperCase())}</span>
          <Link href={`/crm/metas?mes=${shiftMonth(month, 1)}`} className={buttonClasses({ variant: "secondary", size: "sm" })} aria-label={tr("Mes siguiente")}>→</Link>
          {month !== today.slice(0, 7) && (
            <Link href="/crm/metas" className={buttonClasses({ variant: "ghost", size: "sm" })}>{tr("Este mes")}</Link>
          )}
        </div>
        <div className="flex items-center gap-3">
          {elapsed > 0 && elapsed < 1 && (
            <span className="text-xs text-ink-muted">{tr("Va {pct}% del mes", { pct: String(Math.round(elapsed * 100)) })}</span>
          )}
          <Button size="sm" variant="secondary" disabled={copying} onClick={copy}>
            {copying ? "…" : tr("Copiar metas de {month}", { month: title(prev) })}
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState title={tr("Sin vendedores")} description={tr("Asigna el rol de vendedor en Administración para capturar sus metas.")} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-card-border text-left text-xs text-ink-muted">
                <th className="px-5 py-3 font-medium">{tr("Vendedor")}</th>
                {GOAL_KEYS.map((k) => (
                  <th key={k} className="px-4 py-3 font-medium">{tr(LABEL[k] as "Vendido")}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <GoalRowView key={r.id} month={month} row={r} elapsed={elapsed} />
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {!anyGoal && rows.length > 0 && <p className="text-xs text-ink-muted">{tr("Escribe la meta en cada casilla; se guarda al salir de ella. Déjala vacía si ese dato no tiene meta.")}</p>}
    </div>
  );
}

function GoalRowView({ month, row, elapsed }: { month: string; row: SellerGoal; elapsed: number }) {
  const tr = useTr(CRM_PAGES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const init = (k: GoalKey) => (row.goal?.[k] === null || row.goal?.[k] === undefined ? "" : String(Number(row.goal[k])));
  const [draft, setDraft] = useState<Record<GoalKey, string>>({ sold_mxn: init("sold_mxn"), quotes_sent: init("quotes_sent"), leads_attended: init("leads_attended") });
  const [saved, setSaved] = useState(draft);

  const parse = (s: string) => {
    const clean = s.replace(/[$,\s]/g, "");
    return clean === "" ? null : Number(clean);
  };
  const commit = () => {
    if (GOAL_KEYS.every((k) => draft[k] === saved[k])) return;
    const values = { sold_mxn: parse(draft.sold_mxn), quotes_sent: parse(draft.quotes_sent), leads_attended: parse(draft.leads_attended) };
    if (Object.values(values).some((v) => v !== null && (!Number.isFinite(v) || v < 0))) {
      setDraft(saved);
      return void toast.error(tr("Escribe solo números positivos."));
    }
    const before = saved;
    setSaved(draft); // al instante; se revierte si falla
    start(async () => {
      const r = await saveGoal(row.id, month, values);
      if (!r.ok) {
        setSaved(before);
        setDraft(before);
        toast.error(r.error);
      }
    });
  };

  return (
    <tr className={cn("border-b border-card-border last:border-0", pending && "opacity-70")}>
      <td className="px-5 py-4 align-top font-medium text-ink">{row.name}</td>
      {GOAL_KEYS.map((k) => (
        <td key={k} className="px-4 py-3 align-top">
          <Input
            aria-label={`${tr(LABEL[k] as "Vendido")} · ${row.name}`}
            inputMode={k === "sold_mxn" ? "decimal" : "numeric"}
            placeholder={tr("Sin meta")}
            value={draft[k]}
            onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
            onBlur={commit}
            onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
            className="h-9 w-40 text-sm tabular-nums"
          />
          <ProgressBar k={k} p={progressOf(parse(saved[k]), row.actual[k], elapsed)} />
        </td>
      ))}
    </tr>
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
      <p className="text-[11px] tabular-nums text-ink-muted">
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
