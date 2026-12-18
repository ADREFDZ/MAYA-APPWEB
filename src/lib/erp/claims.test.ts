import { describe, expect, it } from "vitest";
import { acceptedTotal, claimStep, daysSince } from "./claims";

describe("reclamos al proveedor", () => {
  it("avance del reclamo", () => {
    expect(claimStep("borrador")).toBe(0);
    expect(claimStep("enviado")).toBe(1);
    expect(claimStep("por_reponer")).toBe(2);
    expect(claimStep("rechazado")).toBe(3);
    expect(claimStep("cancelado")).toBe(-1);
  });
  it("lo aceptado lleva el IVA en la misma proporción, redondeado como la base", () => {
    const lines = [{ id: "a", amount: 4022 }, { id: "b", amount: 3866.03 }];
    expect(acceptedTotal(lines, new Set(["a", "b"]), 7888.03, 1262.08)).toBe(9150.11);
    expect(acceptedTotal(lines, new Set(["a"]), 7888.03, 1262.08)).toBe(4665.52);
    expect(acceptedTotal(lines, new Set(), 7888.03, 0)).toBe(0);
  });
  it("días desde el envío", () => {
    const now = new Date("2026-12-18T12:00:00Z").getTime();
    expect(daysSince("2026-12-11T10:00:00Z", now)).toBe(7);
    expect(daysSince(null, now)).toBeNull();
  });
});
