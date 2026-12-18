import { describe, expect, it } from "vitest";
import { autoApply, daysLate, invKey, monthTotals, ordKey, receiptAdvance, receiptTotals, roundingCandidates, type Receipt, type ReceiptInvoice, type ReceiptOrder } from "./receipts";

const inv = (id: string, balance: number, due = "2026-11-07"): ReceiptInvoice => ({
  id, order_id: `o-${id}`, order_folio: "9011", delivery_folio: `R-${id}`, cfdi_uuid: "x", date: "2026-10-08", due, total: balance, balance,
});
const ord = (id: string, room: number): ReceiptOrder => ({ id, folio: id, project: null, status: "por_confirmar", date: "2026-12-15", total: room, paid: 0, room, min_needed: 0 });

describe("autoApply", () => {
  it("llena de la más vencida a la más nueva y deja centavos en la última", () => {
    const a = autoApply(65000, [inv("a", 40000), inv("b", 25000.5), inv("c", 60000)], []);
    expect(a).toEqual({ [invKey("a")]: 40000, [invKey("b")]: 25000 });
  });
  it("con un solo pedido abierto, el sobrante va como su anticipo", () => {
    expect(autoApply(50000, [inv("a", 40000)], [ord("p", 90000)])).toEqual({ [invKey("a")]: 40000, [ordKey("p")]: 10000 });
  });
  it("con varios pedidos no adivina: el sobrante queda por asignar", () => {
    const a = autoApply(50000, [inv("a", 40000)], [ord("p", 90000), ord("q", 10000)]);
    expect(a).toEqual({ [invKey("a")]: 40000 });
    expect(receiptTotals(50000, a)).toEqual({ applied: 40000, left: 10000 });
  });
  it("no pasa del saldo del pedido", () => {
    expect(autoApply(500, [], [ord("p", 300)])).toEqual({ [ordKey("p")]: 300 });
  });
  it("monto cero o negativo no aplica nada", () => {
    expect(autoApply(0, [inv("a", 10)], [])).toEqual({});
    expect(autoApply(-5, [inv("a", 10)], [])).toEqual({});
  });
});

describe("roundingCandidates", () => {
  it("propone cerrar saldos de hasta 1.00 de facturas que se cobran", () => {
    const list = [inv("a", 40000), inv("b", 25000.5), inv("c", 100.99)];
    const r = roundingCandidates(list, { [invKey("a")]: 40000, [invKey("b")]: 25000, [invKey("c")]: 99.99 });
    expect(r.map((x) => [x.invoice.id, x.residue])).toEqual([["b", 0.5], ["c", 1]]);
  });
  it("no propone en facturas que no se tocan ni saldos mayores", () => {
    expect(roundingCandidates([inv("a", 10.5), inv("b", 3)], { [invKey("b")]: 1.5 })).toEqual([]);
  });
});

describe("receiptTotals y daysLate", () => {
  it("ignora importes vacíos y redondea", () => {
    expect(receiptTotals(100.1, { a: 33.33, b: 33.33, c: Number.NaN, d: 33.44 })).toEqual({ applied: 100.1, left: 0 });
  });
  it("días vencidos", () => {
    expect(daysLate("2026-11-07", "2026-12-18")).toBe(41);
    expect(daysLate("2026-12-31", "2026-12-18")).toBe(0);
  });
});

describe("totales de la lista", () => {
  const base = { account_id: "a", account_name: "X", bank_account_id: "b", bank_name: null, bank_last4: null, method: "transferencia" as const, reference: null, exchange_rate: null, notes: null, voided_on: null, void_reason: null, created_at: "", created_by: null, roundings: [] };
  const rows: Receipt[] = [
    { ...base, id: "1", folio: "COB-1", received_on: "2026-12-18", currency_code: "MXN", amount: 95000, status: "registrado", apps: [
      { id: "x", folio: "ANT-1", kind: "factura", order_id: "o", order_folio: "9011", project: null, invoice_id: "i", delivery_folio: "R-1", cfdi_uuid: "u", amount: 65000, status: "registrado" },
      { id: "y", folio: "ANT-2", kind: "anticipo", order_id: "p", order_folio: "9020", project: null, invoice_id: null, delivery_folio: null, cfdi_uuid: null, amount: 30000, status: "registrado" },
    ] },
    { ...base, id: "2", folio: "COB-2", received_on: "2026-12-10", currency_code: "MXN", amount: 1000, status: "anulado", apps: [] },
    { ...base, id: "3", folio: "COB-3", received_on: "2026-11-30", currency_code: "USD", amount: 500, status: "registrado", apps: [] },
    { ...base, id: "4", folio: "COB-4", received_on: "2026-12-02", currency_code: "USD", amount: 800, status: "registrado", apps: [] },
  ];
  it("suma el mes por moneda sin anulados", () => {
    expect(monthTotals(rows, "2026-12")).toEqual([["MXN", { received: 95000, invoices: 65000, advances: 30000 }], ["USD", { received: 800, invoices: 0, advances: 0 }]]);
  });
  it("anticipo del cobro", () => {
    expect(receiptAdvance(rows[0])).toBe(30000);
  });
});
