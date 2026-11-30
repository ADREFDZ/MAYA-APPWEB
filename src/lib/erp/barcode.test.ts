import { describe, expect, it } from "vitest";
import { barcodeBars, code128B } from "./barcode";

describe("code128B", () => {
  it("suma 11 módulos por símbolo y 13 el paro", () => {
    const w = code128B("MSI29322");
    // inicio + 8 caracteres + verificador = 10 símbolos de 11, más el paro de 13
    expect(w.reduce((a, b) => a + b, 0)).toBe(10 * 11 + 13);
  });
  it("calcula el verificador módulo 103 («PJJ123C» → 879 mod 103 = 55)", () => {
    const w = code128B("PJJ123C");
    expect(w.slice(w.length - 13, w.length - 7).join("")).toBe("311321");
    expect(w.slice(0, 6).join("")).toBe("211214");
  });
  it("rechaza caracteres fuera de ASCII imprimible", () => {
    expect(() => code128B("Ñ")).toThrow();
  });
  it("deja zona en blanco a los lados", () => {
    const { bars, width } = barcodeBars("A1");
    expect(bars[0].x).toBe(10);
    expect(width).toBeGreaterThan(bars[bars.length - 1].x + bars[bars.length - 1].w);
  });
});
