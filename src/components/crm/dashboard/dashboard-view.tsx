"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Alert, InfoHint, Notice, SegmentedControl, Select, cn } from "@/components/ui";
import { Avatar } from "@/components/ui/display";
import { stageOf } from "@/lib/crm/config";
import type { CrmOption, Seller } from "@/lib/crm/data";
import { FORECAST_SERIES, PERIODS, type Dashboard, type PeriodKey } from "@/lib/crm/dashboard";
import type { ErpSales } from "@/lib/crm/dashboard-erp";
import { OptionTag } from "../board/cells";
import { useLocale, useTrLoose } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";
import { useTr } from "@/lib/i18n/client";
import { CRM_DASHBOARD } from "@/lib/i18n/phrases/crm-dashboard";

let INTL = "es-MX";
const mxnFull = () => new Intl.NumberFormat(INTL, { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
function money(n: number | null): string {
  if (n == null) return "—";
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toLocaleString(INTL, { maximumFractionDigits: 1 })} M`;
  if (Math.abs(n) >= 10_000) return `$${Math.round(n / 1000).toLocaleString(INTL)} ${INTL === "en-US" ? "K" : "mil"}`;
  return mxnFull().format(n);
}
const pct = (n: number | null) => (n == null ? "—" : `${Math.round(n * 100)}%`);
const monthLabel = (m: string) => new Intl.DateTimeFormat(INTL, { month: "short", timeZone: "UTC" }).format(new Date(`${m}-15T12:00:00Z`)).replace(".", "");

export function DashboardView({
  data,
  period,
  owner,
  stallDays,
  today,
  names,
  sellers,
  options,
  error,
  erp = null,
}: {
  data: Dashboard;
  period: PeriodKey;
  owner: string | null;
  stallDays: number;
  today: string;
  names: Record<string, string>;
  sellers: Seller[];
  options: CrmOption[];
  error: string | null;
  /** Cifras del ERP (Paso 7); null si el ERP está apagado. */
  erp?: ErpSales | null;
}) {
  const tr = useTr(CRM_DASHBOARD);
  INTL = INTL_LOCALE[useLocale()];
  const tl = useTrLoose(CRM_DASHBOARD);
  const L = useTrLoose(CRM_CONFIG);
  const router = useRouter();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const setParam = (key: string, value: string | null) => {
    const p = new URLSearchParams(params.toString());
    if (value) p.set(key, value);
    else p.delete(key);
    start(() => router.replace(`/crm/tablero?${p.toString()}`, { scroll: false }));
  };
  const opt = (list: string, code: string) => options.find((o) => o.list === list && o.code === code);
  const k = data.kpis;
  const rangeLabel = `${fmtDay(data.range.from)} – ${fmtDay(data.range.to)}`;

  return (
    <div className={cn("space-y-5 transition-opacity", pending && "opacity-60")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-(--ink) sm:text-3xl">{tr("Tablero de ventas")}</h1>
          <InfoHint>
            Todo sale de la base de datos del CRM. Montos en pesos sin IVA (Valor MXN); los deals en dólares se suman aparte. Ganados y perdidos se cuentan por su fecha de cierre real.
          </InfoHint>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label={tr("Vendedor")} value={owner ?? ""} onChange={(e) => setParam("vendedor", e.target.value || null)} className="h-9 w-48 text-xs">
            <option value="">{tr("Todo el equipo")}</option>
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <SegmentedControl label={tr("Periodo")} size="sm" value={period} onChange={(v) => setParam("periodo", v === "mes" ? null : v)} options={PERIODS.map((p) => ({ value: p.key, label: tl(p.label) }))} />
        </div>
      </div>
      <p className="-mt-3 text-xs text-(--ink-muted)">{rangeLabel}</p>
      {error && <Alert tone="danger">{error}</Alert>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={tr("Pipeline abierto")} value={money(k.pipelineMxn)} sub={`${tr(k.openDeals === 1 ? "{n} deal abierto" : "{n} deals abiertos", { n: k.openDeals })}${k.pipelineUsd ? ` · + USD ${Math.round(k.pipelineUsd).toLocaleString(INTL)} sin convertir` : ""}`} />
        <Kpi label={tr("En Commit")} value={money(k.commitMxn)} sub={k.pipelineMxn ? tr("{pct} del pipeline", { pct: pct(k.commitMxn / k.pipelineMxn) }) : tr("Sin pipeline")} />
        <Kpi label={tr("Ganado")} value={money(k.wonMxn)} sub={tr(k.wonCount === 1 ? "{n} deal ganado" : "{n} deals ganados", { n: k.wonCount })} tone="ok" />
        <Kpi label={tr("Tasa de cierre")} value={pct(k.winRate)} sub={tr("{won} ganados · {lost} perdidos", { won: k.wonCount, lost: k.lostCount })} />
        <Kpi label={tr("Ticket promedio")} value={money(k.avgTicket)} sub={tr("De los deals ganados")} />
        <Kpi label={tr("Ciclo de venta")} value={k.avgCycleDays == null ? "—" : tr("{n} días", { n: Math.round(k.avgCycleDays) })} sub={tr("De creado a ganado")} />
        <Kpi label={tr("Leads nuevos")} value={String(k.newLeads)} sub={tr("Llegaron en el periodo")} />
        <Kpi label={tr("Lead → Deal")} value={pct(k.leadToDeal)} sub={tr("De los leads nuevos")} />
      </div>

      {erp && <ErpSection erp={erp} />}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={tr("Embudo de leads")} hint={tr("Leads activos por etapa hoy; No calificado cuenta solo los descartados en el periodo.")}>
          <Funnel rows={data.leadFunnel.map((r) => ({ key: r.stage, label: L(stageOf("lead", r.stage)?.label ?? r.stage), color: stageOf("lead", r.stage)?.color, value: r.count, text: String(r.count) }))} />
        </Card>
        <Card title={tr("Pipeline de deals")} hint={tr("Deals abiertos por etapa: cantidad y valor (MXN sin IVA).")}>
          <Funnel rows={data.dealFunnel.map((r) => ({ key: r.stage, label: L(stageOf("deal", r.stage)?.label ?? r.stage), color: stageOf("deal", r.stage)?.color, value: r.value, count: r.count, text: `${r.count} · ${money(r.value)}` }))} />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3" title={tr("Pronóstico de cierre")} hint={tr("Valor de los deals abiertos por mes de «Fecha estimada de cierre», según su pronóstico. «Pedidos por confirmar» son pedidos del ERP esperando anticipo (en el mes estimado del deal o en este mes).")}>
          <ForecastChart rows={data.forecastByMonth} />
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-(--ink-muted)">
            {data.overdueClose.count > 0 && (
              <span>
                <span className="font-medium text-danger">{tr("{n} con fecha de cierre vencida", { n: data.overdueClose.count })}</span> · {money(data.overdueClose.value)}
              </span>
            )}
            {data.noClose.count > 0 && (
              <span>
                {tr("{n} sin fecha estimada", { n: data.noClose.count })} · {money(data.noClose.value)}
              </span>
            )}
          </div>
        </Card>
        <Card className="lg:col-span-2" title={tr("Ganado por mes")} hint={tr("Valor de los deals ganados por mes de cierre real (últimos 6 meses).")}>
          <ColumnChart rows={data.wonByMonth.map((r) => ({ key: r.month, label: monthLabel(r.month), value: r.value, tip: `${money(r.value)} · ${r.count} deals` }))} current={today.slice(0, 7)} />
        </Card>
      </div>

      <Card title={tr("Desempeño por vendedor")} hint={tr("Pipeline y vencidos son de hoy; nuevos, ganado y tasa de cierre son del periodo.")}>
        <div className="-mx-5 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="text-[11px] font-medium text-(--ink-muted)">
              <tr className="border-b border-(--border-card)">
                <th className="px-5 py-2 font-medium">{tr("Vendedor")}</th>
                <th className="px-3 py-2 text-right font-medium">{tr("Leads nuevos")}</th>
                <th className="px-3 py-2 text-right font-medium">{tr("Leads activos")}</th>
                <th className="px-3 py-2 text-right font-medium">{tr("Deals abiertos")}</th>
                <th className="px-3 py-2 text-right font-medium">{tr("Pipeline")}</th>
                <th className="px-3 py-2 text-right font-medium">{tr("Ganado")}</th>
                {erp && <th className="px-3 py-2 text-right font-medium">{tr("Vendido (ERP)")}</th>}
                {erp && <th className="px-3 py-2 text-right font-medium">{tr("Cobrado")}</th>}
                <th className="px-3 py-2 text-right font-medium">{tr("Cierre")}</th>
                <th className="px-5 py-2 text-right font-medium">{tr("Vencidos")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-(--border-card)">
              {data.bySeller.map((s) => (
                <tr key={s.id} className="transition-colors hover:bg-(--surface-canvas)">
                  <td className="px-5 py-2.5">
                    <button type="button" onClick={() => setParam("vendedor", s.id)} className="flex items-center gap-2 font-medium text-(--ink) hover:underline">
                      <Avatar name={names[s.id] ?? "?"} size={24} />
                      {names[s.id] ?? tr("Otro usuario")}
                    </button>
                  </td>
                  <Num>{s.newLeads}</Num>
                  <Num>{s.activeLeads}</Num>
                  <Num>{s.openDeals}</Num>
                  <Num>{money(s.pipelineMxn)}</Num>
                  <Num strong>{money(s.wonMxn)}</Num>
                  {erp && <Num strong>{money(erp.bySeller[s.id]?.soldMxn ?? 0)}</Num>}
                  {erp && <Num>{money(erp.bySeller[s.id]?.paidMxn ?? 0)}</Num>}
                  <Num>{pct(s.winRate)}</Num>
                  <td className="px-5 py-2.5 text-right tabular-nums">
                    {s.overdue ? <span className="rounded-full bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger">{s.overdue}</span> : <span className="text-(--ink-muted)">0</span>}
                  </td>
                </tr>
              ))}
              {!data.bySeller.length && (
                <tr>
                  <td colSpan={erp ? 10 : 8} className="px-5 py-8 text-center text-xs text-(--ink-muted)">
                    {tr("Sin datos todavía.")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={tr("Leads por origen")} hint={tr("Leads nuevos del periodo por origen, cuántos ya tienen deal y lo ganado de esos leads.")}>
          <div className="space-y-2">
            {data.byOrigin.map((o) => {
              const meta = opt("origen", o.code);
              return (
                <div key={o.code} className="grid grid-cols-[9.5rem_1fr_auto] items-center gap-3 text-xs">
                  <OptionTag label={meta?.label ?? tr("Sin origen")} color={meta?.color ?? null} />
                  <div className="h-2 overflow-hidden rounded-full bg-(--surface-subtle)" title={tr("{toDeal} de {leads} con deal", { toDeal: o.toDeal, leads: o.leads })}>
                    <div className="h-full rounded-full bg-(--ink)" style={{ width: `${Math.round(o.rate * 100)}%` }} />
                  </div>
                  <span className="w-40 text-right tabular-nums text-(--ink-muted)">
                    <span className="font-medium text-(--ink)">{o.leads}</span> {o.leads === 1 ? "lead" : "leads"} · {pct(o.rate)} a deal{o.wonMxn ? ` · ${money(o.wonMxn)}` : ""}
                  </span>
                </div>
              );
            })}
            {!data.byOrigin.length && <Empty />}
          </div>
        </Card>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          <Card title={tr("Motivos de pérdida")} hint={tr("Deals perdidos en el periodo.")}>
            <Bars rows={data.lossReasons.map((r) => ({ key: r.code, label: opt("motivo_perdida", r.code)?.label ?? tr("Sin motivo"), value: r.count }))} />
          </Card>
          <Card title={tr("Motivos de descarte")} hint={tr("Leads que pasaron a No calificado en el periodo.")}>
            <Bars rows={data.disqualifyReasons.map((r) => ({ key: r.code, label: opt("motivo_no_calificado", r.code)?.label ?? tr("Sin motivo"), value: r.count }))} />
          </Card>
        </div>
      </div>

      <Card
        title={tr("Deals estancados")}
        hint={tr("Deals abiertos que no cambian de etapa hace tiempo, los de mayor valor primero.")}
        actions={
          <SegmentedControl
            label={tr("Días sin moverse")}
            size="sm"
            value={String(stallDays)}
            onChange={(v) => setParam("dias", v === "14" ? null : v)}
            options={[
              { value: "7", label: tr("+7 días") },
              { value: "14", label: tr("+14 días") },
              { value: "30", label: tr("+30 días") },
            ]}
          />
        }
      >
        {data.stalled.length ? (
          <ul className="-mx-5 divide-y divide-(--border-card)">
            {data.stalled.map((d) => {
              const st = stageOf("deal", d.stage);
              return (
                <li key={d.id}>
                  <Link href={`/crm/deals?deal=${d.id}`} className="flex items-center gap-3 px-5 py-2.5 text-sm transition-colors hover:bg-(--surface-canvas)">
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: st?.color }} />
                    <span className="min-w-0 flex-1 truncate font-medium text-(--ink)">{d.name}</span>
                    <span className="hidden w-36 shrink-0 truncate text-xs text-(--ink-muted) sm:block">{st ? L(st.label) : ""}</span>
                    <span className="hidden shrink-0 sm:block" title={names[d.owner_id ?? ""] ?? ""}>
                      <Avatar name={names[d.owner_id ?? ""] ?? "?"} size={22} />
                    </span>
                    <span className="w-24 shrink-0 text-right tabular-nums text-(--ink)">{money(d.value_mxn)}</span>
                    <span className="w-20 shrink-0 text-right text-xs font-medium tabular-nums text-warning">{tr("{n} días", { n: d.days })}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty text={tr("Ningún deal estancado. ¡Bien!")} />
        )}
      </Card>
    </div>
  );
}

function fmtDay(iso: string) {
  return new Intl.DateTimeFormat(INTL, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "ok" }) {
  return (
    <div className="rounded-(--radius-card) border border-(--border-card) bg-white p-4 shadow-(--shadow-card)" style={{ animation: "maya-fade-up 260ms ease-out" }}>
      <p className="text-xs font-medium text-(--ink-muted)">{label}</p>
      <p className={cn("mt-1.5 text-2xl font-semibold tracking-tight tabular-nums", value === "—" ? "text-(--ink-muted)/50" : tone === "ok" ? "text-ok" : "text-(--ink)")}>{value}</p>
      <p className="mt-1 truncate text-[11px] text-(--ink-muted)">{sub}</p>
    </div>
  );
}

function Card({ title, hint, actions, children, className }: { title: string; hint?: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card)", className)} style={{ animation: "maya-fade-up 300ms ease-out" }}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <h2 className="text-sm font-semibold text-(--ink)">{title}</h2>
          {hint && <InfoHint>{hint}</InfoHint>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Num({ children, strong }: { children: React.ReactNode; strong?: boolean }) {
  return <td className={cn("px-3 py-2.5 text-right tabular-nums", strong ? "font-medium text-(--ink)" : "text-(--ink-muted)")}>{children}</td>;
}

function Empty({ text }: { text?: string }) {
  const tr = useTr(CRM_DASHBOARD);
  return <p className="py-6 text-center text-xs text-(--ink-muted)">{text ?? tr("Sin datos en este periodo.")}</p>;
}

/** Embudo: una barra por etapa con su color, ancho proporcional y conversión respecto a la anterior. */
function Funnel({ rows }: { rows: { key: string; label: string; color?: string; value: number; count?: number; text: string }[] }) {
  const tr = useTr(CRM_DASHBOARD);
  if (rows.every((r) => !r.value && !r.count)) return <Empty text={tr("Todavía no hay registros.")} />;
  // Si nadie capturó montos, el ancho sale de la cantidad.
  const byValue = rows.some((r) => r.value);
  const size = (r: (typeof rows)[number]) => (byValue ? r.value : (r.count ?? 0));
  const max = Math.max(1, ...rows.map(size));
  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <div key={r.key} className="group grid grid-cols-[11rem_1fr] items-center gap-3">
          <span className="flex items-center gap-2 truncate text-xs text-(--ink)">
            <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: r.color }} />
            {r.label}
          </span>
          <div className="flex items-center gap-2">
            <div className="h-6 min-w-1 rounded-r-[4px] transition-all duration-500" style={{ width: `${Math.max(2, (size(r) / max) * 100)}%`, backgroundColor: r.color, opacity: size(r) ? 1 : 0.25 }} />
            <span className="shrink-0 text-xs tabular-nums text-(--ink-muted)">{r.text}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Barras horizontales de una sola serie (conteos). */
function Bars({ rows }: { rows: { key: string; label: string; value: number }[] }) {
  if (!rows.length) return <Empty />;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="space-y-2">
      {rows.slice(0, 7).map((r) => (
        <div key={r.key} className="text-xs">
          <div className="mb-1 flex justify-between gap-2">
            <span className="truncate text-(--ink)">{r.label}</span>
            <span className="tabular-nums text-(--ink-muted)">{r.value}</span>
          </div>
          <div className="h-2 rounded-full bg-(--surface-subtle)">
            <div className="h-full rounded-full bg-(--ink)/80" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Columnas de una serie con globo al pasar el cursor. */
function ColumnChart({ rows, current }: { rows: { key: string; label: string; value: number; tip: string }[]; current: string }) {
  const tr = useTr(CRM_DASHBOARD);
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (rows.every((r) => !r.value)) return <Empty text={tr("Aún no hay deals ganados en estos meses.")} />;
  return (
    <div className="mb-6 flex h-52 items-end gap-3 border-b border-(--border-card) pt-6">
      {rows.map((r) => (
        <div key={r.key} className="group relative flex h-full flex-1 flex-col items-center justify-end">
          <span className="pointer-events-none absolute -top-1 z-10 whitespace-nowrap rounded-md bg-(--maya-neutral-black) px-2 py-1 text-[11px] !text-white opacity-0 transition-opacity group-hover:opacity-100">{r.tip}</span>
          <div className={cn("w-full max-w-10 rounded-t-[4px] transition-all duration-500", r.key === current ? "bg-(--ink)" : "bg-(--ink)/45 group-hover:bg-(--ink)/70")} style={{ height: `${(r.value / max) * 100}%`, minHeight: r.value ? 4 : 0 }} />
          <span className="absolute -bottom-5 text-[11px] capitalize text-(--ink-muted)">{r.label}</span>
        </div>
      ))}
    </div>
  );
}

/** Columnas apiladas por pronóstico (Commit, Probably, Sin pronóstico), con leyenda y globo. */
function ForecastChart({ rows }: { rows: { month: string; pedido: number; commit: number; probable: number; sin: number }[] }) {
  const tl = useTrLoose(CRM_DASHBOARD);
  const tr = useTr(CRM_DASHBOARD);
  const total = (r: (typeof rows)[number]) => r.pedido + r.commit + r.probable + r.sin;
  const max = Math.max(1, ...rows.map(total));
  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-4 text-xs text-(--ink-muted)">
        {FORECAST_SERIES.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ backgroundColor: s.color }} />
            {tl(s.label)} · <span className="tabular-nums text-(--ink)">{money(rows.reduce((a, r) => a + r[s.key], 0))}</span>
          </span>
        ))}
      </div>
      {rows.every((r) => !total(r)) ? (
        <Empty text={tr("Ningún deal abierto tiene fecha estimada de cierre en los próximos 6 meses.")} />
      ) : (
        <div className="flex h-52 items-end gap-4 border-b border-(--border-card) pt-6">
          {rows.map((r) => {
            const t = total(r);
            return (
              <div key={r.month} className="group relative flex h-full flex-1 flex-col items-center justify-end">
                <span className="pointer-events-none absolute -top-1 z-10 whitespace-nowrap rounded-md bg-(--maya-neutral-black) px-2 py-1 text-[11px] !text-white opacity-0 transition-opacity group-hover:opacity-100">
                  {money(t)}{r.pedido ? ` · Pedidos ${money(r.pedido)}` : ""} · C {money(r.commit)} · P {money(r.probable)}
                </span>
                <div className="flex w-full max-w-12 flex-col-reverse gap-[2px] transition-all duration-500" style={{ height: `${(t / max) * 100}%` }}>
                  {FORECAST_SERIES.map((s, i) =>
                    r[s.key] ? (
                      <div
                        key={s.key}
                        className={cn(i === FORECAST_SERIES.length - 1 || FORECAST_SERIES.slice(i + 1).every((n) => !r[n.key]) ? "rounded-t-[4px]" : "")}
                        style={{ height: `${(r[s.key] / t) * 100}%`, backgroundColor: s.color, minHeight: 3 }}
                      />
                    ) : null,
                  )}
                </div>
                <span className="absolute -bottom-5 text-[11px] capitalize text-(--ink-muted)">{monthLabel(r.month)}</span>
              </div>
            );
          })}
        </div>
      )}
      <div className="h-5" />
    </div>
  );
}

/** Paso 7 (ADR-065): lo que dice el ERP — vendido, por confirmar, cobrado, por cobrar — y si cuadra con el CRM. */
function ErpSection({ erp }: { erp: ErpSales }) {
  const L = useTrLoose(CRM_CONFIG);
  const tr = useTr(CRM_DASHBOARD);
  const r = erp.reconcile;
  return (
    <Card title={tr("Ventas en el ERP")} hint={tr("Sale de los pedidos y anticipos del ERP. Vendido: pedidos confirmados por fecha de confirmación (sin IVA, tipo de cambio de ese día). Cobrado y por cobrar: con IVA. Por confirmar y por cobrar en dólares, al tipo de cambio de hoy.")}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={tr("Vendido")} value={money(erp.sold.mxn)} sub={tr(erp.sold.count === 1 ? "{n} pedido confirmado · sin IVA" : "{n} pedidos confirmados · sin IVA", { n: erp.sold.count })} tone="ok" />
        <Kpi label={tr("Por confirmar")} value={money(erp.pending.mxn)} sub={erp.pending.count ? tr("{n} esperando anticipo · el más viejo de {d} días", { n: erp.pending.count, d: erp.pending.oldestDays }) : tr("Ningún pedido esperando anticipo")} />
        <Kpi label={tr("Cobrado")} value={money(erp.paid.mxn)} sub={tr(erp.paid.count === 1 ? "{n} anticipo o pago · con IVA" : "{n} anticipos y pagos · con IVA", { n: erp.paid.count })} />
        <Kpi label={tr("Por cobrar")} value={money(erp.receivable.mxn)} sub={tr(erp.receivable.count === 1 ? "Saldo de {n} pedido · con IVA" : "Saldo de {n} pedidos · con IVA", { n: erp.receivable.count })} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {r.ok ? (
          <Notice tone="ok" title={tr("Cuadra con el CRM")}>{tr("Lo ganado en el CRM coincide con los pedidos confirmados del ERP en este periodo.")}</Notice>
        ) : (
          <Notice tone="warning" title={tr("No cuadra con el CRM")}>
            <ul className="mt-1 space-y-1">
              {r.wonNoOrder.map((x) => (
                <li key={x.dealId}>
                  <Link href={`/crm/deals?deal=${x.dealId}`} className="font-medium text-(--ink) underline">{x.name}</Link> · {tr("deal ganado a mano, sin pedido confirmado")}
                </li>
              ))}
              {r.orderDealNotWon.map((x) => (
                <li key={x.orderId}>
                  <Link href={`/erp/sales/pedidos/${x.orderId}`} className="font-medium text-(--ink) underline">{tr("Pedido {folio}", { folio: x.folio })}</Link> {tr("confirmado · su deal")}{" "}
                  <Link href={`/crm/deals?deal=${x.dealId}`} className="underline">{x.name}</Link> {tr("no está en Ganada")} ({L(stageOf("deal", x.stage)?.label ?? x.stage)})
                </li>
              ))}
            </ul>
          </Notice>
        )}

        <div className="rounded-xl border border-(--border-card) p-3">
          <p className="mb-2 text-xs font-medium text-(--ink-muted)">{tr("Pedidos esperando anticipo")}</p>
          {erp.pending.list.length ? (
            <ul className="divide-y divide-(--border-card)">
              {erp.pending.list.map((p) => (
                <li key={p.id} className="flex items-center gap-3 py-1.5 text-xs">
                  <Link href={`/erp/sales/pedidos/${p.id}`} className="font-medium text-(--ink) hover:underline">{tr("Pedido {folio}", { folio: p.folio })}</Link>
                  <span className="min-w-0 flex-1 truncate text-(--ink-muted)">{p.name}</span>
                  <span className="tabular-nums text-(--ink)">{money(p.mxn)}</span>
                  <span className={cn("w-16 text-right tabular-nums", p.days >= 7 ? "font-medium text-danger" : "text-(--ink-muted)")}>{p.days} {p.days === 1 ? tr("día") : tr("días")}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-3 text-center text-xs text-(--ink-muted)">{tr("Ninguno por ahora.")}</p>
          )}
        </div>
      </div>
    </Card>
  );
}
