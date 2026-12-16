import { describe, expect, it } from "vitest";
import { storageStatus } from "./notice-shared";

const unit = (id: string, qty: number) => ({ stock_unit_id: id, serial: id, product: "X", sku: null, block: null, bundle: null, length_cm: null, width_cm: null, qty, unit_code: "M2", image_path: null });

describe("storageStatus", () => {
  const n = { units: [unit("a", 4.35), unit("b", 4.5)], ready_since: "2026-12-16", free_until: "2026-12-31", free_days: 15 };
  it("dentro de los días sin costo", () => {
    const s = storageStatus(n, new Set(["a", "b"]), 10, "2026-12-19");
    expect(s).toMatchObject({ daysIn: 3, daysOver: 0, pending: 2, amount: null, expired: false });
  });
  it("vencido: días × m² en bodega × tarifa", () => {
    const s = storageStatus(n, new Set(["a"]), 10, "2027-01-05");
    expect(s).toMatchObject({ daysOver: 5, pending: 1, m2: 4.35, amount: 217.5, expired: true });
  });
  it("sin tarifa: no calcula importe", () => {
    expect(storageStatus(n, new Set(["a"]), null, "2027-01-05")?.amount).toBeNull();
  });
  it("ya se entregó todo: no vence", () => {
    expect(storageStatus(n, new Set(), 10, "2027-01-05")?.expired).toBe(false);
  });
  it("sin enviar: no hay plazo", () => {
    expect(storageStatus({ ...n, ready_since: null, free_until: null }, new Set(["a"]), 10)).toBeNull();
  });
});
