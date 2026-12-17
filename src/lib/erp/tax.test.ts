import { describe, expect, it } from "vitest";
import { knownSatKeys, satLabel, taxForMaterial, type MaterialTax } from "./tax";

const D: MaterialTax[] = [
  { material: "Mármol", sat_product_key: "11111605", sat_description: "Mármol", tariff_code: "6802.91.01", confirmed: true },
  { material: "Piedra caliza", sat_product_key: "11111608", sat_description: "Caliza", tariff_code: "6802.92.91", confirmed: false },
  { material: "Caliza", sat_product_key: "11111608", sat_description: "Caliza", tariff_code: "6802.92.91", confirmed: false },
];

describe("tax", () => {
  it("propone por material sin importar mayúsculas ni espacios", () => {
    expect(taxForMaterial(D, " mármol ")?.sat_product_key).toBe("11111605");
    expect(taxForMaterial(D, "Porcelanato")).toBeNull();
    expect(taxForMaterial(D, "")).toBeNull();
  });
  it("etiqueta y claves conocidas", () => {
    expect(satLabel("11111605", D)).toBe("11111605 · Mármol");
    expect(satLabel("01010101", D)).toBe("01010101");
    expect(satLabel(null, D)).toBe("—");
    expect(knownSatKeys(D).map((k) => k.key)).toEqual(["11111605", "11111608"]);
  });
});
