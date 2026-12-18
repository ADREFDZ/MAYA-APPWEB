import { describe, expect, it } from "vitest";
import { proposeSchedule, scheduleTotals } from "./scheduled-payments";

const base = { total: 41500, programmed: 0, today: "2026-12-18", payer: "u1" };

describe("propuesta de pagos programados", () => {
  it("anticipo y saldo con las condiciones del proveedor", () => {
    const r = proposeSchedule({ ...base, advancePct: 30, days: 0, eta: "2027-01-15" });
    expect(r.map((x) => [x.concept, x.amount, x.due_date])).toEqual([
      ["Anticipo 30%", "12450.00", "2026-12-18"],
      ["Saldo 70%", "29050.00", "2027-01-15"],
    ]);
  });
  it("sin llegada: el saldo a 30 días", () => {
    expect(proposeSchedule({ ...base, advancePct: 50, days: 0 })[1].due_date).toBe("2027-01-17");
  });
  it("sin anticipo: un pago a los días de crédito", () => {
    const r = proposeSchedule({ ...base, advancePct: 0, days: 60 });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ concept: "Pago", amount: "41500.00", due_date: "2027-02-16" });
  });
  it("si ya hay pagos programados, propone solo el resto", () => {
    const r = proposeSchedule({ ...base, programmed: 12450, advancePct: 30, days: 0 });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ concept: "Saldo", amount: "29050.00", pct: "70" });
  });
  it("suma lo programado y lo pagado sin los cancelados", () => {
    const t = scheduleTotals([{ amount: 12450, status: "pagado" }, { amount: 29050, status: "programado" }, { amount: 999, status: "cancelado" }], 41500);
    expect(t).toEqual({ programmed: 41500, paid: 12450, unscheduled: 0, pending: 29050 });
  });
});
