import { describe, expect, it } from "vitest";
import { monthBounds, monthElapsed, progressOf, shiftMonth } from "./goals";

describe("metas mensuales", () => {
  it("límites y cambio de mes", () => {
    expect(monthBounds("2026-02")).toEqual({ first: "2026-02-01", from: "2026-02-01", to: "2026-02-28" });
    expect(monthBounds("2028-02").to).toBe("2028-02-29");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });
  it("parte del mes que ya pasó", () => {
    expect(monthElapsed("2026-12", "2026-12-15")).toBeCloseTo(15 / 31);
    expect(monthElapsed("2026-11", "2026-12-15")).toBe(1);
    expect(monthElapsed("2027-01", "2026-12-15")).toBe(0);
  });
  it("avance y ritmo", () => {
    expect(progressOf(null, 5, 0.5).status).toBe("sin_meta");
    expect(progressOf(0, 5, 0.5).status).toBe("sin_meta");
    expect(progressOf("100000", 100000, 0.5)).toMatchObject({ goal: 100000, pct: 100, status: "cumplida" });
    expect(progressOf(100, 46, 0.5).status).toBe("en_ritmo"); // esperado 50, lleva 92 %
    expect(progressOf(100, 40, 0.5).status).toBe("atrasada");
  });
});
