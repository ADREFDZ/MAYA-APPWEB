import { describe, expect, it } from "vitest";
import { lastMonths, manualProblems, monthRange, monthsBetween, nextToClose, previewRule, ruleProblems, sampleFor, treeOrder, type RuleLine } from "./accounting";

const V2: RuleLine[] = [
  { side: "cargo", account_code: "105.001", amount_key: "total", aux_kind: "cliente" },
  { side: "abono", account_code: "401.000", amount_key: "base", aux_kind: "pedido" },
  { side: "abono", account_code: "209.000", amount_key: "iva", aux_kind: "ninguno" },
];

describe("reglas de póliza", () => {
  it("la factura de la entrega 1 del ejemplo de Marco cuadra", () => {
    const p = previewRule(V2, sampleFor("V2"));
    expect(p.debit).toBe(464000);
    expect(p.credit).toBe(464000);
    expect(p.balanced).toBe(true);
  });
  it("el cobro del anticipo usa sus propios importes", () => {
    const v1: RuleLine[] = [
      { side: "cargo", account_code: "102.010", amount_key: "total", aux_kind: "banco" },
      { side: "abono", account_code: "218.000", amount_key: "base", aux_kind: "pedido" },
      { side: "abono", account_code: "208.000", amount_key: "iva", aux_kind: "ninguno" },
    ];
    expect(previewRule(v1, sampleFor("V1"))).toMatchObject({ debit: 812000, credit: 812000, balanced: true });
  });
  it("detecta una regla que no cuadra o sin abono", () => {
    expect(previewRule(V2.slice(0, 2), sampleFor("V2")).balanced).toBe(false);
    expect(ruleProblems([V2[0]])).toContain("La regla necesita al menos un cargo y un abono.");
    expect(ruleProblems(V2)).toEqual([]);
  });
});

describe("póliza manual", () => {
  it("pide comentario, dos renglones y que cuadre", () => {
    expect(manualProblems([{ account_code: "700.002", debit: 100, credit: 0 }], "corto")).toHaveLength(3);
    expect(manualProblems([{ account_code: "700.002", debit: 100, credit: 0 }, { account_code: "102.010", debit: 0, credit: 90 }], "Comisión del banco de noviembre")).toEqual(["Los cargos y los abonos no cuadran."]);
    expect(manualProblems([{ account_code: "700.002", debit: 100, credit: 0 }, { account_code: "102.010", debit: 0, credit: 100 }], "Comisión del banco de noviembre")).toEqual([]);
  });
  it("un renglón no lleva cargo y abono a la vez", () => {
    expect(manualProblems([{ account_code: "a", debit: 5, credit: 5 }, { account_code: "b", debit: 0, credit: 0 }], "Comisión del banco")).toContain("Cada renglón lleva cargo o abono, no los dos.");
  });
});

describe("meses y catálogo", () => {
  it("los últimos meses no se recorren por la zona horaria", () => {
    expect(lastMonths(3, new Date(2026, 0, 31, 23, 30))).toEqual(["2026-01-01", "2025-12-01", "2025-11-01"]);
    expect(monthRange("2026-12-01")).toEqual(["2026-12-01", "2027-01-01"]);
  });
  it("ordena el catálogo como árbol", () => {
    const t = treeOrder([
      { code: "105.002", parent_code: "105.00" },
      { code: "102.010", parent_code: "102.000" },
      { code: "105.00", parent_code: null },
      { code: "102.000", parent_code: null },
      { code: "105.001", parent_code: "105.00" },
    ]);
    expect(t.map((a) => `${a.depth}:${a.code}`)).toEqual(["0:102.000", "1:102.010", "0:105.00", "1:105.001", "1:105.002"]);
  });
});

describe("periodos", () => {
  it("lista los meses desde el arranque", () => {
    expect(monthsBetween("2026-11-01", "2027-02-01")).toEqual(["2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
  });
  it("el siguiente por cerrar es el primero abierto", () => {
    expect(nextToClose("2026-11-01", "2027-02-01", new Set(["2026-11-01"]))).toBe("2026-12-01");
    expect(nextToClose("2026-11-01", "2026-12-01", new Set(["2026-11-01"]))).toBe("2026-12-01");
  });
});

describe("diferencia cambiaria", () => {
  it("la utilidad va en abonos y la pérdida en cargos", () => {
    const base = [
      { side: "cargo" as const, account_code: "2107-000-000", amount_key: "base_aplicada" as const, aux_kind: "pedido" as const, fx_basis: "origen" as const },
      { side: "abono" as const, account_code: "1103-000-000", amount_key: "total_aplicado" as const, aux_kind: "cliente" as const },
    ];
    expect(ruleProblems([...base, { side: "abono", account_code: "4004-000-000", amount_key: "utilidad_cambiaria", aux_kind: "ninguno" }])).toEqual([]);
    expect(ruleProblems([...base, { side: "cargo", account_code: "4004-000-000", amount_key: "utilidad_cambiaria", aux_kind: "ninguno" }]))
      .toContain("La utilidad cambiaria va en abonos y la pérdida cambiaria en cargos.");
  });
});
