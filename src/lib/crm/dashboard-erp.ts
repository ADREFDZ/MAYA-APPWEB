/**
 * Tablero real (Paso 7, ADR-065): cifras de venta sacadas de los documentos del ERP (funciones puras).
 *  - Vendido: pedidos confirmados (o cerrados) por fecha de confirmación; sin IVA; en pesos con el
 *    tipo de cambio del día de la confirmación (el mismo que deja fijo el valor del deal).
 *  - Por confirmar: pedidos esperando el anticipo (sin IVA, al tipo de cambio de hoy).
 *  - Cobrado: anticipos y pagos registrados en el periodo (con IVA: es el dinero que entró).
 *  - Por cobrar: saldo de los pedidos confirmados (con IVA, al tipo de cambio de hoy).
 *  - ¿Cuadra?: Ganado del CRM contra Vendido del ERP.
 */
import { todayInMexico } from "./config";

export type DOrder = {
  id: string;
  folio: string;
  deal_id: string | null;
  owner_id: string | null;
  status: string;
  currency_code: string;
  subtotal: number | string;
  discount_total: number | string;
  total: number | string;
  paid_total: number | string;
  confirmed_at: string | null;
  created_at: string;
};
export type DPayment = { order_id: string; amount: number | string; currency_code: string | null; exchange_rate: number | string | null; received_on: string; status: string };
export type DRate = { rate_date: string; rate: number | string };
export type DErpDeal = { id: string; name: string; stage: string; owner_id: string | null; closed_at: string | null; expected_close: string | null };

const n = (v: unknown) => (v === null || v === undefined || v === "" ? 0 : Number(v));
const inRange = (d: string | null, r: { from: string; to: string }) => Boolean(d && d >= r.from && d <= r.to);
const days = (from: string, to: string) => Math.max(0, Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000));

/** Tipo de cambio USD→MXN vigente en una fecha: el más reciente hasta esa fecha (o el primero conocido). */
export function rateOn(rates: DRate[], date: string): number | null {
  if (!rates.length) return null;
  const sorted = [...rates].sort((a, b) => a.rate_date.localeCompare(b.rate_date));
  let best: DRate | null = null;
  for (const r of sorted) if (r.rate_date <= date) best = r;
  return n((best ?? sorted[0]).rate) || null;
}

/** Importe en pesos. MXN tal cual; USD con el tipo de cambio dado o el del día. */
export function toMxn(amount: number, currency: string | null, date: string, rates: DRate[], explicit?: number | null): number {
  if (!currency || currency === "MXN") return amount;
  if (currency === "USD") {
    const r = explicit && explicit > 0 ? explicit : rateOn(rates, date);
    return r ? amount * r : 0;
  }
  return 0;
}

export function computeErpSales(input: {
  orders: DOrder[];
  payments: DPayment[];
  rates: DRate[];
  deals: DErpDeal[];
  today: string;
  range: { from: string; to: string };
}) {
  const { orders, payments, rates, deals, today, range } = input;
  const dealById = new Map(deals.map((d) => [d.id, d]));
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const confirmedDay = (o: DOrder) => (o.confirmed_at ? todayInMexico(new Date(o.confirmed_at)) : null);
  const net = (o: DOrder) => n(o.subtotal) - n(o.discount_total);

  // Vendido
  const sold = orders.filter((o) => (o.status === "confirmado" || o.status === "cerrado") && inRange(confirmedDay(o), range));
  const soldMxn = (o: DOrder) => toMxn(net(o), o.currency_code, confirmedDay(o) ?? today, rates);

  // Por confirmar
  const pending = orders.filter((o) => o.status === "por_confirmar");
  const pendingMxn = (o: DOrder) => toMxn(net(o), o.currency_code, today, rates);

  // Cobrado
  const paid = payments.filter((p) => p.status === "registrado" && inRange(p.received_on, range) && orderById.has(p.order_id));
  const paidMxn = (p: DPayment) => toMxn(n(p.amount), p.currency_code ?? orderById.get(p.order_id)?.currency_code ?? "MXN", p.received_on, rates, n(p.exchange_rate) || null);

  // Por cobrar
  const open = orders.filter((o) => o.status === "confirmado" && n(o.total) - n(o.paid_total) > 0.005);
  const balanceMxn = (o: DOrder) => toMxn(n(o.total) - n(o.paid_total), o.currency_code, today, rates);

  // ¿Cuadra?
  const confirmedDeals = new Set(orders.filter((o) => o.status === "confirmado" || o.status === "cerrado").map((o) => o.deal_id).filter(Boolean) as string[]);
  const wonNoOrder = deals
    .filter((d) => d.stage === "ganada" && inRange(d.closed_at, range) && !confirmedDeals.has(d.id))
    .map((d) => ({ dealId: d.id, name: d.name }));
  const orderDealNotWon = sold
    .filter((o) => o.deal_id && dealById.has(o.deal_id) && dealById.get(o.deal_id)!.stage !== "ganada")
    .map((o) => ({ orderId: o.id, folio: o.folio, dealId: o.deal_id!, name: dealById.get(o.deal_id!)!.name, stage: dealById.get(o.deal_id!)!.stage }));

  // Por vendedor (dueño del pedido)
  const bySeller: Record<string, { soldMxn: number; paidMxn: number }> = {};
  const add = (id: string | null, key: "soldMxn" | "paidMxn", v: number) => {
    if (!id) return;
    (bySeller[id] ??= { soldMxn: 0, paidMxn: 0 })[key] += v;
  };
  for (const o of sold) add(o.owner_id, "soldMxn", soldMxn(o));
  for (const p of paid) add(orderById.get(p.order_id)?.owner_id ?? null, "paidMxn", paidMxn(p));

  // Pedidos por confirmar por mes (fecha estimada de cierre del deal; si no tiene o ya pasó, este mes)
  const thisMonth = today.slice(0, 7);
  const pendingByMonth: Record<string, number> = {};
  for (const o of pending) {
    const exp = o.deal_id ? dealById.get(o.deal_id)?.expected_close : null;
    const m = exp && exp.slice(0, 7) > thisMonth ? exp.slice(0, 7) : thisMonth;
    pendingByMonth[m] = (pendingByMonth[m] ?? 0) + pendingMxn(o);
  }

  const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);
  return {
    sold: { mxn: sum(sold, soldMxn), count: sold.length },
    pending: {
      mxn: sum(pending, pendingMxn),
      count: pending.length,
      oldestDays: pending.length ? Math.max(...pending.map((o) => days(todayInMexico(new Date(o.created_at)), today))) : 0,
      list: pending
        .map((o) => ({ id: o.id, folio: o.folio, dealId: o.deal_id, name: o.deal_id ? (dealById.get(o.deal_id)?.name ?? "") : "", mxn: pendingMxn(o), days: days(todayInMexico(new Date(o.created_at)), today) }))
        .sort((a, b) => b.days - a.days)
        .slice(0, 5),
    },
    paid: { mxn: sum(paid, paidMxn), count: paid.length },
    receivable: { mxn: sum(open, balanceMxn), count: open.length },
    reconcile: { ok: !wonNoOrder.length && !orderDealNotWon.length, wonNoOrder, orderDealNotWon },
    bySeller,
    pendingByMonth,
  };
}
export type ErpSales = ReturnType<typeof computeErpSales>;
