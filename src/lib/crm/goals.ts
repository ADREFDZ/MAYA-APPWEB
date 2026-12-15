/**
 * Metas mensuales por vendedor (funciones puras). La meta la captura gerencia; el avance sale de los datos:
 * Vendido (pedidos confirmados, sin IVA, MXN), cotizaciones enviadas y leads atendidos.
 */
export type GoalKey = "sold_mxn" | "quotes_sent" | "leads_attended";
export const GOAL_KEYS: GoalKey[] = ["sold_mxn", "quotes_sent", "leads_attended"];
export type GoalRow = { owner_id: string; month: string; sold_mxn: number | string | null; quotes_sent: number | null; leads_attended: number | null };
export type Actuals = Record<GoalKey, number>;

/** «2026-12» → primer y último día del mes. */
export function monthBounds(month: string): { first: string; from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { first: `${y}-${mm}-01`, from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}` };
}

/** Mes anterior o siguiente: shiftMonth("2026-01", -1) → "2025-12". */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Qué parte del mes ya pasó (0 a 1), contando el día de hoy completo. Meses pasados = 1; futuros = 0. */
export function monthElapsed(month: string, today: string): number {
  const { from, to } = monthBounds(month);
  if (today < from) return 0;
  if (today > to) return 1;
  const days = Number(to.slice(8));
  return Number(today.slice(8)) / days;
}

export type Progress = { goal: number | null; actual: number; pct: number | null; expected: number | null; status: "sin_meta" | "cumplida" | "en_ritmo" | "atrasada" };

/**
 * Avance contra la meta. «Ritmo»: lo que debería llevar a la fecha (meta × parte del mes que ya pasó).
 * En ritmo si lleva al menos 90 % de lo esperado.
 */
export function progressOf(goalRaw: number | string | null | undefined, actual: number, elapsed: number): Progress {
  const goal = goalRaw === null || goalRaw === undefined || goalRaw === "" ? null : Number(goalRaw);
  if (goal === null || !(goal > 0)) return { goal: null, actual, pct: null, expected: null, status: "sin_meta" };
  const pct = (actual / goal) * 100;
  const expected = goal * elapsed;
  const status = actual >= goal ? "cumplida" : actual >= expected * 0.9 ? "en_ritmo" : "atrasada";
  return { goal, actual, pct, expected, status };
}
