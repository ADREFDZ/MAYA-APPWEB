import { describe, expect, it } from "vitest";
import { normalizeCompany, suggestSkuSupplier } from "./sku-supplier";

const codes = [
  { kind: "proveedor", code: "001", name: "Excellent Stone Co. Ldt" },
  { kind: "proveedor", code: "002", name: "Petromar" },
  { kind: "proveedor", code: "004", name: "KRISHNASAI GRANITES (INDI) PVT.LTD" },
  { kind: "proveedor", code: "010", name: "Mármoles del Bajío S.A. de C.V." },
  { kind: "proveedor", code: "011", name: "Stone Italia" },
  { kind: "proveedor", code: "012", name: "Stone Italia Group" },
  { kind: "material", code: "02", name: "Petromar" },
];

describe("normalizeCompany", () => {
  it("quita acentos, signos y sufijos de sociedad", () => {
    expect(normalizeCompany("Mármoles del Bajío, S.A. de C.V.")).toBe("marmoles del bajio");
    expect(normalizeCompany("Excellent Stone Co., Ltd.")).toBe("excellent stone");
    expect(normalizeCompany("KRISHNASAI GRANITES (INDIA) PVT. LTD")).toBe("krishnasai granites");
  });
});

describe("suggestSkuSupplier", () => {
  it("encuentra el mismo nombre escrito distinto", () => {
    expect(suggestSkuSupplier(codes, "EXCELLENT STONE CO LTD")).toBe("001");
    expect(suggestSkuSupplier(codes, "Marmoles del Bajio SA de CV")).toBe("010");
    expect(suggestSkuSupplier(codes, "Krishnasai Granites Pvt Ltd")).toBe("004");
  });
  it("acepta uno contenido en otro si es único", () => {
    expect(suggestSkuSupplier(codes, "Petromar Granitos")).toBe("002");
  });
  it("no sugiere si hay dos posibles, si no hay o si el nombre es muy corto", () => {
    expect(suggestSkuSupplier(codes, "Stone Italia Group SpA")).toBe("012");
    expect(suggestSkuSupplier(codes, "Italia")).toBeNull();
    expect(suggestSkuSupplier(codes, "Canteras de Jalisco")).toBeNull();
    expect(suggestSkuSupplier(codes, "SA")).toBeNull();
    expect(suggestSkuSupplier(codes, null)).toBeNull();
  });
  it("solo mira códigos de proveedor", () => {
    expect(suggestSkuSupplier(codes.filter((c) => c.code !== "002"), "Petromar")).toBeNull();
  });
});
