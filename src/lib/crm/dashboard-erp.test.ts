import { describe, expect, it } from "vitest";
import { computeErpSales, rateOn, toMxn, type DOrder } from "./dashboard-erp";

const order = (o: Partial<DOrder>): DOrder => ({
  id: Math.random().toString(36),
  folio: "9001",
  deal_id: null,
  owner_id: "a",
  status: "por_confirmar",
  currency_code: "MXN",
  subtotal: 1000,
  discount_total: 0,
  total: 1160,
  paid_total: 0,
  confirmed_at: null,
  created_at: "2026-12-01T18:00:00Z",
  ...o,
});
const rates = [
  { rate_date: "2026-11-27", rate: 18.5 },
  { rate_date: "2026-12-02", rate: 19.6533 },
];
const range = { from: "2026-12-01", to: "2026-12-31" };

describe("tipo de cambio (ADR-065)", () => {
  it("toma el vigente en la fecha", () => {
    expect(rateOn(rates, "2026-12-01")).toBe(18.5);
    expect(rateOn(rates, "2026-12-03")).toBe(19.6533);
    expect(rateOn(rates, "2026-01-01")).toBe(18.5);
    expect(rateOn([], "2026-12-01")).toBeNull();
  });
  it("convierte a pesos", () => {
    expect(toMxn(100, "MXN", "2026-12-03", rates)).toBe(100);
    expect(toMxn(100, "USD", "2026-12-03", rates)).toBeCloseTo(1965.33);
    expect(toMxn(100, "USD", "2026-12-03", rates, 20)).toBe(2000);
  });
});

describe("tablero real (ADR-065)", () => {
  const deals = [
    { id: "d1", name: "Casa A", stage: "ganada", owner_id: "a", closed_at: "2026-12-02", expected_close: null },
    { id: "d2", name: "Casa B", stage: "ganada", owner_id: "a", closed_at: "2026-12-02", expected_close: null },
    { id: "d3", name: "Casa C", stage: "en_negociacion", owner_id: "b", closed_at: null, expected_close: "2027-02-10" },
  ];
  const orders = [
    order({ id: "o1", folio: "9001", deal_id: "d1", status: "confirmado", subtotal: 10000, total: 11600, paid_total: 5800, confirmed_at: "2026-12-02T18:00:00Z" }),
    order({ id: "o2", folio: "9002", deal_id: "d3", owner_id: "b", status: "por_confirmar", currency_code: "USD", subtotal: 1000, total: 1160 }),
    order({ id: "o3", folio: "9003", status: "cancelado" }),
  ];
  const payments = [
    { order_id: "o1", amount: 5800, currency_code: "MXN", exchange_rate: null, received_on: "2026-12-02", status: "registrado" },
    { order_id: "o1", amount: 999, currency_code: "MXN", exchange_rate: null, received_on: "2026-12-02", status: "anulado" },
  ];
  const r = computeErpSales({ orders, payments, rates, deals, today: "2026-12-03", range });

  it("vendido, cobrado, por cobrar y por confirmar", () => {
    expect(r.sold).toEqual({ mxn: 10000, count: 1 });
    expect(r.paid).toEqual({ mxn: 5800, count: 1 });
    expect(r.receivable).toEqual({ mxn: 5800, count: 1 });
    expect(r.pending.count).toBe(1);
    expect(r.pending.mxn).toBeCloseTo(19653.3);
    expect(r.pending.oldestDays).toBe(2);
  });
  it("¿cuadra?: deal ganado sin pedido", () => {
    expect(r.reconcile.ok).toBe(false);
    expect(r.reconcile.wonNoOrder).toEqual([{ dealId: "d2", name: "Casa B" }]);
    expect(r.reconcile.orderDealNotWon).toEqual([]);
  });
  it("por vendedor y por confirmar por mes", () => {
    expect(r.bySeller.a).toEqual({ soldMxn: 10000, paidMxn: 5800 });
    expect(r.pendingByMonth["2027-02"]).toBeCloseTo(19653.3);
  });
});
