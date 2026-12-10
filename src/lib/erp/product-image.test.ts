import { describe, expect, it } from "vitest";
import { imageFiles, imageVariantPath, isOriginalPath, productImageUrl } from "./product-image";

const id = "8f0c2a7e-1111-4222-8333-944455556666";

describe("fotos de producto", () => {
  it("arma las rutas de cada versión desde la original", () => {
    expect(imageVariantPath(`${id}/1733800000000.jpg`, "original")).toBe(`${id}/1733800000000.jpg`);
    expect(imageVariantPath(`${id}/1733800000000.jpg`, "lg")).toBe(`${id}/1733800000000-lg`);
    expect(imageVariantPath(`${id}/1733800000000.png`, "sm")).toBe(`${id}/1733800000000-sm`);
  });

  it("lista los tres archivos para borrarlos juntos", () => {
    expect(imageFiles(`${id}/5.webp`)).toEqual([`${id}/5.webp`, `${id}/5-lg`, `${id}/5-sm`]);
  });

  it("solo acepta originales del mismo producto", () => {
    expect(isOriginalPath(id, `${id}/123.jpg`)).toBe(true);
    expect(isOriginalPath(id, `${id}/123-lg`)).toBe(false);
    expect(isOriginalPath(id, `otro/123.jpg`)).toBe(false);
    expect(isOriginalPath(id, `${id}/../x/123.jpg`)).toBe(false);
    expect(isOriginalPath(id, `${id}/123.gif`)).toBe(false);
  });

  it("sin foto no hay URL; por defecto da la miniatura", () => {
    expect(productImageUrl(null)).toBeNull();
    expect(productImageUrl(`${id}/1.jpg`)).toMatch(/product-images\/.+\/1-sm$/);
    expect(productImageUrl(`${id}/1.jpg`, "original")).toMatch(/\/1\.jpg$/);
  });
});
