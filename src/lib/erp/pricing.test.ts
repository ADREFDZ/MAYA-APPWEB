import { describe, expect, it } from "vitest";
import { DEFAULT_PRICE_SETTINGS, marginOf, minMarginFor, netPrice, pct, priceForMargin, profitability } from "./pricing";

describe("pricing", () => {
  it("precio mínimo y sugerido como la hoja de rentabilidad", () => {
    expect(priceForMargin(2261.7, 0.3)).toBe(3231);
    expect(priceForMargin(2261.7, 0.5)).toBe(4523.4);
    expect(priceForMargin(1050, 0.2)).toBe(1312.5);
  });
  it("sin costo o margen inválido no hay precio", () => {
    expect(priceForMargin(null, 0.3)).toBeNull();
    expect(priceForMargin(0, 0.3)).toBeNull();
    expect(priceForMargin(100, 1)).toBeNull();
  });
  it("margen de un precio", () => {
    expect(marginOf(4200, 2261.7)).toBeCloseTo(0.4615, 4);
    expect(marginOf(0, 100)).toBeNull();
  });
  it("margen mínimo por origen", () => {
    expect(minMarginFor(true, DEFAULT_PRICE_SETTINGS)).toBe(0.2);
    expect(minMarginFor(false, DEFAULT_PRICE_SETTINGS)).toBe(0.3);
  });
  it("rentabilidad y comisión", () => {
    expect(profitability(171675, 134421, 0.1)).toEqual({ profit: 37254, margin: 37254 / 171675, commission: 3725.4, net: 33528.6 });
    expect(profitability(100, 120, 0.1).commission).toBe(0);
  });
  it("precio neto y porcentaje", () => {
    expect(netPrice(3000, 5)).toBe(2850);
    expect(pct(0.3)).toBe("30%");
    expect(pct(0.4615)).toBe("46.2%");
    expect(pct(null)).toBe("—");
  });
});
