/**
 * Tablero de dirección del CRM: métricas calculadas solo con datos de la base (funciones puras).
 * Montos en MXN sin IVA (value_mxn). Desde ADR-061, los deals con cotización o pedido en USD ya traen
 * value_mxn convertido; solo las estimaciones capturadas en USD (sin pesos) se reportan aparte.
 */
import { addDays } from "./agenda";

export type DLead = { id: string; stage: string; owner_id: string | null; origin: string | null; deal_id: string | null; created_at: string; stage_changed_at: string; disqualify_reason: string | null; next_follow_up: string | null };
export type DDeal = {
  id: string; name: string; stage: string; owner_id: string | null; lead_id: string | null; value_mxn: number | null; value_usd: number | null;
  forecast: string | null; expected_close: string | null; closed_at: string | null; created_at: string; stage_changed_at: string; loss_reason: string | null; next_follow_up: string | null;
};
export type DTask = { owner_id: string | null; due_date: string };

export const OPEN_DEAL = ["cotizacion_solicitada", "cotizacion_enviada", "en_negociacion", "en_pausa"];
export const ACTIVE_LEAD = ["por_contactar", "contactado_sin_respuesta", "contactado_con_respuesta", "calificado"];

export type PeriodKey = "mes" | "mes_pasado" | "trimestre" | "90d" | "anio";
export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: "mes", label: "Este mes" },
  { key: "mes_pasado", label: "Mes pasado" },
  { key: "trimestre", label: "Este trimestre" },
  { key: "90d", label: "Últimos 90 días" },
  { key: "anio", label: "Este año" },
];

/** Rango [desde, hasta] (inclusive) en fechas de México. */
export function periodRange(key: PeriodKey, today: string): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const monthStart = (yy: number, mm: number) => `${yy}-${pad(mm)}-01`;
  const monthEnd = (yy: number, mm: number) => addDays(mm === 12 ? monthStart(yy + 1, 1) : monthStart(yy, mm + 1), -1);
  switch (key) {
    case "mes_pasado": {
      const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
      return { from: monthStart(py, pm), to: monthEnd(py, pm) };
    }
    case "trimestre": {
      const q = Math.floor((m - 1) / 3) * 3 + 1;
      return { from: monthStart(y, q), to: monthEnd(y, q + 2) };
    }
    case "90d":
      return { from: addDays(today, -89), to: today };
    case "anio":
      return { from: `${y}-01-01`, to: `${y}-12-31` };
    default:
      return { from: monthStart(y, m), to: monthEnd(y, m) };
  }
}

const day = (ts: string | null) => (ts ? ts.slice(0, 10) : null);
const inRange = (d: string | null, r: { from: string; to: string }) => Boolean(d && d >= r.from && d <= r.to);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b.slice(0, 10)}T12:00:00Z`) - Date.parse(`${a.slice(0, 10)}T12:00:00Z`)) / 86_400_000);

export function monthKey(iso: string) {
  return iso.slice(0, 7);
}
export function nextMonths(today: string, n: number): string[] {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => {
    const mm = ((m - 1 + i) % 12) + 1;
    const yy = y + Math.floor((m - 1 + i) / 12);
    return `${yy}-${String(mm).padStart(2, "0")}`;
  });
}
export function lastMonths(today: string, n: number): string[] {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => {
    const k = m - 1 - (n - 1 - i);
    const yy = y + Math.floor(k / 12);
    const mm = ((k % 12) + 12) % 12 + 1;
    return `${yy}-${String(mm).padStart(2, "0")}`;
  });
}

export function computeDashboard(input: { leads: DLead[]; deals: DDeal[]; tasks: DTask[]; today: string; period: PeriodKey; stallDays: number }) {
  const { leads, deals, tasks, today, stallDays } = input;
  const r = periodRange(input.period, today);
  const open = deals.filter((d) => OPEN_DEAL.includes(d.stage));
  const won = deals.filter((d) => d.stage === "ganada" && inRange(d.closed_at, r));
  const lost = deals.filter((d) => d.stage === "perdida" && inRange(d.closed_at, r));
  const newLeads = leads.filter((l) => inRange(day(l.created_at), r));
  const mxn = (d: DDeal) => Number(d.value_mxn ?? 0);

  const kpis = {
    pipelineMxn: sum(open.map(mxn)),
    pipelineUsd: sum(open.filter((d) => !d.value_mxn).map((d) => Number(d.value_usd ?? 0))),
    openDeals: open.length,
    wonMxn: sum(won.map(mxn)),
    wonCount: won.length,
    lostCount: lost.length,
    winRate: won.length + lost.length ? won.length / (won.length + lost.length) : null,
    avgTicket: won.length ? sum(won.map(mxn)) / won.length : null,
    avgCycleDays: won.length ? sum(won.map((d) => daysBetween(d.created_at, d.closed_at!))) / won.length : null,
    newLeads: newLeads.length,
    leadToDeal: newLeads.length ? newLeads.filter((l) => l.deal_id).length / newLeads.length : null,
    commitMxn: sum(open.filter((d) => d.forecast === "compromiso_pago").map(mxn)),
  };

  const leadFunnel = ACTIVE_LEAD.concat("no_calificado").map((stage) => ({ stage, count: leads.filter((l) => l.stage === stage && (stage !== "no_calificado" || inRange(day(l.stage_changed_at), r))).length }));
  const dealFunnel = OPEN_DEAL.map((stage) => {
    const xs = open.filter((d) => d.stage === stage);
    return { stage, count: xs.length, value: sum(xs.map(mxn)) };
  });

  const months = nextMonths(today, 6);
  const forecastByMonth = months.map((month) => {
    const xs = open.filter((d) => d.expected_close && monthKey(d.expected_close) === month);
    const by = (code: string | null) => sum(xs.filter((d) => (code === null ? !d.forecast || d.forecast === "sin_pronostico" : d.forecast === code)).map(mxn));
    return { month, pedido: 0, commit: by("compromiso_pago"), probable: by("probable"), sin: by(null) };
  });
  const overdueClose = open.filter((d) => d.expected_close && d.expected_close < `${months[0]}-01`);
  const noClose = open.filter((d) => !d.expected_close);

  const wonByMonth = lastMonths(today, 6).map((month) => {
    const xs = deals.filter((d) => d.stage === "ganada" && d.closed_at && monthKey(d.closed_at) === month);
    return { month, value: sum(xs.map(mxn)), count: xs.length };
  });

  const countBy = <T,>(xs: T[], key: (x: T) => string | null) => {
    const m = new Map<string, number>();
    for (const x of xs) {
      const k = key(x) ?? "sin_dato";
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count);
  };
  const lossReasons = countBy(lost, (d) => d.loss_reason);
  const disqualifyReasons = countBy(
    leads.filter((l) => l.stage === "no_calificado" && inRange(day(l.stage_changed_at), r)),
    (l) => l.disqualify_reason,
  );

  const owners = new Set<string>();
  for (const x of [...leads, ...deals]) if (x.owner_id) owners.add(x.owner_id);
  const bySeller = [...owners].map((id) => {
    const myOpen = open.filter((d) => d.owner_id === id);
    const myWon = won.filter((d) => d.owner_id === id);
    const myLost = lost.filter((d) => d.owner_id === id);
    const overdueTasks = tasks.filter((t) => t.owner_id === id && t.due_date < today).length;
    const overdueFollow = [...leads.filter((l) => ACTIVE_LEAD.includes(l.stage)), ...myOpen].filter((x) => x.owner_id === id && x.next_follow_up && x.next_follow_up < today).length;
    return {
      id,
      newLeads: newLeads.filter((l) => l.owner_id === id).length,
      activeLeads: leads.filter((l) => l.owner_id === id && ACTIVE_LEAD.includes(l.stage)).length,
      openDeals: myOpen.length,
      pipelineMxn: sum(myOpen.map(mxn)),
      wonMxn: sum(myWon.map(mxn)),
      wonCount: myWon.length,
      winRate: myWon.length + myLost.length ? myWon.length / (myWon.length + myLost.length) : null,
      overdue: Math.max(overdueTasks, overdueFollow),
    };
  }).sort((a, b) => b.wonMxn - a.wonMxn || b.pipelineMxn - a.pipelineMxn);

  const leadById = new Map(leads.map((l) => [l.id, l]));
  const byOrigin = countBy(newLeads, (l) => l.origin).map(({ code, count }) => {
    const mine = newLeads.filter((l) => (l.origin ?? "sin_dato") === code);
    const wonFrom = won.filter((d) => d.lead_id && (leadById.get(d.lead_id)?.origin ?? "sin_dato") === code);
    return { code, leads: count, toDeal: mine.filter((l) => l.deal_id).length, rate: count ? mine.filter((l) => l.deal_id).length / count : 0, wonMxn: sum(wonFrom.map(mxn)) };
  });

  const stalled = open
    .map((d) => ({ ...d, days: daysBetween(d.stage_changed_at, today) }))
    .filter((d) => d.days >= stallDays)
    .sort((a, b) => mxn(b) - mxn(a) || b.days - a.days)
    .slice(0, 10);

  return { range: r, kpis, leadFunnel, dealFunnel, forecastByMonth, overdueClose: { count: overdueClose.length, value: sum(overdueClose.map(mxn)) }, noClose: { count: noClose.length, value: sum(noClose.map(mxn)) }, wonByMonth, lossReasons, disqualifyReasons, bySeller, byOrigin, stalled };
}
export type Dashboard = ReturnType<typeof computeDashboard>;

/** Colores del pronóstico (siempre con leyenda y montos). «Pedidos por confirmar» viene del ERP (ADR-065). */
export const FORECAST_SERIES = [
  { key: "pedido", label: "Pedidos por confirmar", color: "#2D3436" },
  { key: "commit", label: "Commit", color: "#257DE0" },
  { key: "probable", label: "Probably", color: "#F47230" },
  { key: "sin", label: "Sin pronóstico", color: "#00B894" },
] as const;
