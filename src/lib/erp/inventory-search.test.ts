import { describe, expect, it } from "vitest";
import { daysUntil, exactSlab, lifeSteps, holdEndsSoon, isCurrent, pickable, productMatches, slabMatches, slabState, stateCounts, type SearchSlab } from "./inventory-search";

const base: SearchSlab = {
  id: "a",
  serial: "1005-15",
  barcode: "MSI4531",
  supplier_barcode: null,
  supplier_ref: "43",
  block: "P102BD",
  bundle: "2",
  status: "disponible",
  logistics_status: "recibida",
  condition_status: "buena",
  qty_on_hand: 6.5,
  pl_qty: null,
  unit_code: "M2",
  hold_by: null,
};
const s = (over: Partial<SearchSlab>): SearchSlab => ({ ...base, ...over });
const TODAY = "2026-12-07";

describe("estado de la placa", () => {
  it("clasifica disponible, apartada, en pedido y en tránsito", () => {
    expect(slabState(base)).toBe("disponible");
    expect(slabState(s({ status: "apartada" }))).toBe("apartada");
    expect(slabState(s({ status: "asignada" }))).toBe("pedido");
    expect(slabState(s({ logistics_status: "en_transito", pl_qty: 5 }))).toBe("transito");
  });
  it("vendidas, entregadas, de baja o sin cantidad no son inventario actual", () => {
    expect(isCurrent(s({ status: "vendida" }))).toBe(false);
    expect(isCurrent(s({ status: "entregada" }))).toBe(false);
    expect(isCurrent(s({ condition_status: "baja" }))).toBe(false);
    expect(isCurrent(s({ qty_on_hand: 0 }))).toBe(false);
    expect(isCurrent(s({ logistics_status: "en_transito", qty_on_hand: 0, pl_qty: 4 }))).toBe(true);
  });
});

describe("tarjetas de estado", () => {
  it("cuenta por estado, las mías y las que vencen pronto", () => {
    const rows = [
      base,
      s({ id: "b", status: "apartada", hold_by: "yo" }),
      s({ id: "c", status: "apartada", hold_by: "otra" }),
      s({ id: "d", status: "asignada", alloc_order_status: "por_confirmar", alloc_hold_until: "2026-12-08" }),
      s({ id: "e", status: "asignada", alloc_order_status: "confirmado", alloc_hold_until: null }),
      s({ id: "f", logistics_status: "en_transito", qty_on_hand: 0, pl_qty: 4 }),
      s({ id: "g", status: "vendida" }),
    ];
    const c = stateCounts(rows, "yo", TODAY);
    expect(c.disponible).toEqual({ n: 1, m2: 6.5 });
    expect(c.apartada).toEqual({ n: 2, mine: 1 });
    expect(c.pedido).toEqual({ n: 2, pending: 1, soon: 1 });
    expect(c.transito).toEqual({ n: 1, m2: 4 });
  });
  it("vence pronto: 2 días o menos, o ya vencido; solo por confirmar", () => {
    expect(daysUntil(TODAY, "2026-12-09")).toBe(2);
    expect(holdEndsSoon(s({ status: "asignada", alloc_order_status: "por_confirmar", alloc_hold_until: "2026-12-09" }), TODAY)).toBe(true);
    expect(holdEndsSoon(s({ status: "asignada", alloc_order_status: "por_confirmar", alloc_hold_until: "2026-12-05" }), TODAY)).toBe(true);
    expect(holdEndsSoon(s({ status: "asignada", alloc_order_status: "por_confirmar", alloc_hold_until: "2026-12-12" }), TODAY)).toBe(false);
  });
});

describe("búsqueda", () => {
  it("encuentra la placa por serie, código, bloque, bundle o núm. del proveedor", () => {
    expect(slabMatches(base, "1005-15")).toBe(true);
    expect(slabMatches(base, "msi4531")).toBe(true);
    expect(slabMatches(base, "p102")).toBe(true);
    expect(slabMatches(base, "arabescato")).toBe(false);
    expect(slabMatches(base, "")).toBe(false);
  });
  it("material sin acentos ni mayúsculas", () => {
    expect(productMatches(["Mármol Blanco", "011"], "marmol")).toBe(true);
    expect(productMatches(["Calacatta"], "travertino")).toBe(false);
    expect(productMatches(["X"], "  ")).toBe(true);
  });
  it("lectura exacta de escáner: una sola placa", () => {
    const rows = [base, s({ id: "b", serial: "1005-16", barcode: "MSI4532" })];
    expect(exactSlab(rows, "msi4532")?.id).toBe("b");
    expect(exactSlab(rows, "1005-1")).toBeNull();
    expect(exactSlab([base, s({ id: "b" })], "MSI4531")).toBeNull();
  });
});

describe("qué se puede elegir", () => {
  it("disponibles se apartan y cotizan; mis apartadas solo se cotizan", () => {
    expect(pickable(base, "yo")).toEqual({ hold: true, quote: true });
    expect(pickable(s({ status: "apartada", hold_by: "yo" }), "yo")).toEqual({ hold: false, quote: true });
    expect(pickable(s({ status: "apartada", hold_by: "otra" }), "yo")).toEqual({ hold: false, quote: false });
    expect(pickable(s({ status: "asignada" }), "yo")).toEqual({ hold: false, quote: false });
  });
  it("en tránsito, dañadas o pendientes de revisar no se eligen", () => {
    expect(pickable(s({ logistics_status: "en_transito", pl_qty: 4 }), "yo").quote).toBe(false);
    expect(pickable(s({ condition_status: "danada" }), "yo").hold).toBe(false);
    expect(pickable(s({ condition_status: "pendiente_inspeccion" }), "yo").quote).toBe(false);
  });
});


describe("línea de vida", () => {
  const base = { transit: false, receivedOn: "2025-02-28", status: "disponible" as const, heldAt: null, orderFolio: null, delivery: null, exitDate: null };
  it("disponible: solo recibida, y es el paso actual", () => {
    expect(lifeSteps(base).map((s) => s.state)).toEqual(["actual", "pendiente", "pendiente", "pendiente", "pendiente"]);
  });
  it("en tránsito: el primer paso dice «En tránsito»", () => {
    const s = lifeSteps({ ...base, transit: true });
    expect(s[0]).toMatchObject({ label: "En tránsito", state: "actual" });
  });
  it("en pedido sin apartado: apartada queda omitida", () => {
    const s = lifeSteps({ ...base, status: "asignada", orderFolio: "9009" });
    expect(s.map((x) => x.state)).toEqual(["hecho", "omitido", "actual", "pendiente", "pendiente"]);
    expect(s[2].label).toBe("Pedido 9009");
  });
  it("entregada con remisión", () => {
    const s = lifeSteps({ ...base, status: "entregada", orderFolio: "9009", delivery: { status: "entregada", folio: "R-1", date: "2026-12-10" }, exitDate: null });
    expect(s.map((x) => x.state)).toEqual(["hecho", "omitido", "hecho", "hecho", "actual"]);
    expect(s[4].date).toBe("2026-12-10");
  });
});
