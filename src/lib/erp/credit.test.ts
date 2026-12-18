import { describe, expect, it } from "vitest";
import { isLocked, normalizeCredit, releaseCheck, usedPct, type CreditStatus } from "./credit";

const base = (o: Partial<CreditStatus>): CreditStatus => ({
  account_id: "a", status: "ok", has_credit: true, limit: 200000, currency: "MXN", days: 30, hold_days: 7, blocked: false, exempt: false,
  lock_note: null, used: 140000, overdue: 0, max_late: null, open_orders: 0, available: 60000, ...o,
});

describe("releaseCheck", () => {
  it("vencido detiene aunque la factura esté pagada", () => {
    expect(releaseCheck(base({ status: "vencido" }), 0)).toBe("vencido");
  });
  it("factura pagada sale", () => {
    expect(releaseCheck(base({ status: "retenido" }), 0)).toBe("ok");
    expect(releaseCheck(null, 0)).toBe("ok");
  });
  it("con saldo: a crédito, retenido, excedido o contado", () => {
    expect(releaseCheck(base({}), 100)).toBe("a_credito");
    expect(releaseCheck(base({ status: "retenido" }), 100)).toBe("retenido");
    expect(releaseCheck(base({ status: "excedido" }), 100)).toBe("excedido");
    expect(releaseCheck(base({ status: "contado", has_credit: false }), 100)).toBe("contado");
    expect(releaseCheck(null, 100)).toBe("contado");
  });
});

describe("normalizeCredit e isLocked", () => {
  it("convierte importes de texto", () => {
    const c = normalizeCredit({ account_id: "a", status: "excedido", has_credit: true, limit: "50000.00", used: "65000.50", overdue: "0", max_late: null, available: "-15000.50", days: 30, hold_days: 0, currency: "MXN" })!;
    expect(c.limit).toBe(50000);
    expect(c.available).toBe(-15000.5);
    expect(c.max_late).toBeNull();
    expect(isLocked(c)).toBe(true);
    expect(Math.round(usedPct(c))).toBe(130);
  });
  it("sin dato", () => {
    expect(normalizeCredit(null)).toBeNull();
    expect(isLocked(null)).toBe(false);
  });
});
