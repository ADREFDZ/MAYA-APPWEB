import { describe, expect, it } from "vitest";
import { approverFor, reqPending } from "./shared";

describe("autorización de OC por monto (igual que private.erp_po_approver)", () => {
  it("sin rangos la autoriza Gerencia de ventas", () => {
    expect(approverFor([], 10)).toBe("gerencia_ventas");
  });
  it("elige el rango más alto que no pasa el total", () => {
    const rules = [
      { min_mxn: 0, approver_role: null },
      { min_mxn: 250000, approver_role: "gerencia_ventas" },
      { min_mxn: 1000000, approver_role: "direccion" },
    ];
    expect(approverFor(rules, 1000)).toBeNull();
    expect(approverFor(rules, 250000)).toBe("gerencia_ventas");
    expect(approverFor(rules, 2_000_000)).toBe("direccion");
  });
  it("debajo del primer rango la autoriza Gerencia de ventas", () => {
    expect(approverFor([{ min_mxn: 50000, approver_role: "direccion" }], 100)).toBe("gerencia_ventas");
  });
});

describe("lo que falta de una requisición", () => {
  it("solo cuenta si está por comprar", () => {
    expect(reqPending({ qty: 120, qty_covered: 60, status: "por_comprar" })).toBe(60);
    expect(reqPending({ qty: 120, qty_covered: 120, status: "en_oc" })).toBe(0);
  });
});
