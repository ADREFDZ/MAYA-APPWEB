import { describe, expect, it } from "vitest";
import { agingByCustomer, bucketOf, buildStatement, daysPastDue, dueDate, termsText, totalsByCurrency, type OpenItem } from "./receivables";

const base: OpenItem = {
  kind: "factura", id: "f1", account_id: "a1", account_name: "CLIENTE DE PRUEBA", account_code: "C-1", seller_name: "Vendedora", terms: "Contado",
  credit_days: 0, credit_limit: null, credit_currency: null, credit_blocked: false, order_id: "o1", order_folio: "9001", job_name: null,
  delivery_folio: "9001-1", cfdi_uuid: null, date: "2026-12-01", currency: "MXN", total: 1000, paid: 0, balance: 1000,
};
const item = (p: Partial<OpenItem>): OpenItem => ({ ...base, ...p });

describe("antigüedad", () => {
  it("vence en la fecha del CFDI más los días de crédito", () => {
    expect(dueDate(item({ credit_days: 30 }))).toBe("2026-12-31");
    expect(dueDate(item({ credit_days: 0 }))).toBe("2026-12-01");
    expect(daysPastDue(item({ credit_days: 30 }), "2026-12-18")).toBe(0);
    expect(daysPastDue(item({}), "2026-12-18")).toBe(17);
  });
  it("agrupa por días vencidos", () => {
    expect(bucketOf(item({ credit_days: 30 }), "2026-12-18")).toBe("por_vencer");
    expect(bucketOf(item({ date: "2026-12-18" }), "2026-12-18")).toBe("por_vencer");
    expect(bucketOf(item({ date: "2026-11-18" }), "2026-12-18")).toBe("d1_30");
    expect(bucketOf(item({ date: "2026-11-17" }), "2026-12-18")).toBe("d31_60");
    expect(bucketOf(item({ date: "2026-09-19" }), "2026-12-18")).toBe("d61_90");
    expect(bucketOf(item({ date: "2026-09-18" }), "2026-12-18")).toBe("d90");
  });
});

describe("resumen por cliente", () => {
  const rows = agingByCustomer(
    [
      item({ id: "f1", date: "2026-12-10", balance: 500 }),
      item({ id: "f2", date: "2026-08-01", balance: 300.1 }),
      item({ id: "o2", kind: "anticipo", balance: 200 }),
      item({ id: "f3", account_id: "a1", currency: "USD", balance: 100, date: "2026-12-17" }),
      item({ id: "f4", account_id: "a2", account_name: "OTRO CLIENTE", balance: 50, credit_limit: 100, date: "2026-12-17", credit_days: 15 }),
      item({ id: "f5", account_id: "a3", account_name: "SIN SALDO", balance: 0 }),
    ],
    "2026-12-18",
  );
  it("separa monedas, suma por antigüedad y resta anticipos", () => {
    const mxn = rows.find((r) => r.key === "a1|MXN")!;
    expect(mxn.balance).toBe(800.1);
    expect(mxn.buckets.d1_30).toBe(500);
    expect(mxn.buckets.d90).toBe(300.1);
    expect(mxn.overdue).toBe(800.1);
    expect(mxn.deposits).toBe(200);
    expect(mxn.net).toBe(600.1);
    expect(mxn.invoices).toBe(2);
    expect(rows.find((r) => r.key === "a1|USD")!.balance).toBe(100);
    expect(rows.some((r) => r.account_id === "a3")).toBe(false);
  });
  it("lo más viejo primero y uso del límite de crédito", () => {
    expect(rows[0].key).toBe("a1|MXN");
    const other = rows.find((r) => r.account_id === "a2")!;
    expect(other.buckets.por_vencer).toBe(50);
    expect(other.limitUsed).toBe(0.5);
  });
  it("totales por moneda", () => {
    const t = Object.fromEntries(totalsByCurrency(rows));
    expect(t.MXN).toEqual({ balance: 850.1, overdue: 800.1, d90: 300.1, deposits: 200 });
    expect(t.USD.balance).toBe(100);
  });
});

describe("estado de cuenta", () => {
  const mv = (p: Partial<import("./receivables").AccountMove>) => ({ id: "m", date: "2026-12-01", kind: "factura" as const, doc: "x", order_id: null, order_folio: null, reference: null, currency: "MXN", charge: 0, credit: 0, ...p });
  it("saldo anterior, cargos, abonos y saldo acumulado", () => {
    const [st] = buildStatement(
      [
        mv({ id: "a", date: "2026-10-05", kind: "anticipo", credit: 700 }),
        mv({ id: "b", date: "2026-10-20", charge: 1000 }),
        mv({ id: "c", date: "2026-12-02", kind: "cobro", credit: 300 }),
        mv({ id: "d", date: "2026-12-02", charge: 500 }),
        mv({ id: "e", date: "2026-12-31", charge: 999 }),
      ],
      "2026-12-01",
      "2026-12-18",
    );
    expect(st.opening).toBe(300);
    expect(st.moves.map((m) => [m.id, m.running])).toEqual([["d", 800], ["c", 500]]);
    expect(st).toMatchObject({ charges: 500, credits: 300, closing: 500 });
  });
  it("una moneda por estado de cuenta", () => {
    const list = buildStatement([mv({ charge: 10 }), mv({ currency: "USD", charge: 5 })], "2026-01-01", "2026-12-31");
    expect(list.map((s) => [s.currency, s.closing])).toEqual([["MXN", 10], ["USD", 5]]);
  });
});

describe("condiciones", () => {
  const d = (n: number) => `${n} días`;
  it("no repite los días si ya vienen en el nombre", () => {
    expect(termsText("Crédito 30 días", 30, "Contado", d)).toBe("Crédito 30 días");
    expect(termsText("Neto", 15, "Contado", d)).toBe("Neto · 15 días");
    expect(termsText(null, 0, "Contado", d)).toBe("Contado");
    expect(termsText(null, 20, "Contado", d)).toBe("20 días");
  });
});
