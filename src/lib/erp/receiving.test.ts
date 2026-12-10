import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, byBlock, findByScan, receiptSummary, sampleIds } from "./receiving";

const slabs = (block: string, n: number, start = 1) => Array.from({ length: n }, (_, i) => ({ id: `${block}-${start + i}`, block }));

describe("recepción guiada", () => {
  it("agrupa por bloque en orden", () => {
    const g = byBlock([...slabs("A", 2), { id: "x", block: null }, ...slabs("B", 1)]);
    expect(g.map((x) => x.block)).toEqual(["A", "Sin bloque", "B"]);
  });

  it("sugiere primera y última de cada bloque con 2 por bloque", () => {
    const s = sampleIds([...slabs("A", 10), ...slabs("B", 3)], 2);
    expect([...s].sort()).toEqual(["A-1", "A-10", "B-1", "B-3"]);
  });

  it("reparte 3 a lo largo del bloque y toma todas si el bloque es chico", () => {
    expect([...sampleIds(slabs("A", 9), 3)]).toEqual(["A-1", "A-5", "A-9"]);
    expect(sampleIds(slabs("A", 2), 3).size).toBe(2);
    expect(sampleIds(slabs("A", 5), 0).size).toBe(0);
    expect([...sampleIds(slabs("A", 5), 1)]).toEqual(["A-3"]);
  });

  it("resume: la medida real manda y las faltantes no entran", () => {
    const units = [{ id: "a", plQty: 5 }, { id: "b", plQty: 5 }, { id: "c", plQty: 4 }, { id: "d", plQty: 3 }];
    const checks = { a: { result: "bien" as const, qty: 4.8 }, b: { result: "danada" as const, qty: null }, c: { result: "falta" as const, qty: null } };
    const r = receiptSummary(units, checks, DEFAULT_RULES);
    expect(r).toMatchObject({ total: 4, checked: 3, pending: 1, ok: 1, damaged: 1, missing: 1, plQty: 17, done: false });
    expect(r.inQty).toBeCloseTo(9.8);
    expect(receiptSummary(units, checks, { ...DEFAULT_RULES, measure_wins: "packing_list" }).inQty).toBe(10);
  });

  it("encuentra la placa por código MSI, serie o código del proveedor", () => {
    const list = [{ serial: "SIPL7-1", barcode: "MSI001", supplier_barcode: "P-9", supplier_ref: "12" }];
    expect(findByScan(list, " msi001 ")).toBe(list[0]);
    expect(findByScan(list, "sipl7-1")).toBe(list[0]);
    expect(findByScan(list, "P-9")).toBe(list[0]);
    expect(findByScan(list, "nada")).toBeNull();
  });
});
