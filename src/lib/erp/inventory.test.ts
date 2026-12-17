import { describe, expect, it } from "vitest";
import { areaM2, formatDims, formatQty, friendlyDbError, productSchema, quantityError, stockUnitSchema } from "./inventory";

const UUID = "3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90";

describe("areaM2", () => {
  it("calcula m² a 4 decimales como la base de datos", () => {
    expect(areaM2(320, 190)).toBe(6.08);
    expect(areaM2(321.5, 187.3)).toBe(6.0217);
  });
  it("sin medidas completas no hay área", () => {
    expect(areaM2(320, null)).toBeNull();
    expect(areaM2(0, 190)).toBeNull();
  });
});

describe("formatos", () => {
  it("cantidades con su unidad", () => {
    expect(formatQty(6.08, "M2")).toBe("6.08 m²");
    expect(formatQty("5.0000", "PZA")).toBe("5 pza");
  });
  it("medidas", () => {
    expect(formatDims(320, 190)).toBe("320 × 190 cm");
    expect(formatDims(null, 190)).toBe("—");
  });
});

describe("productSchema", () => {
  const base = { sku: "MAR-001", name: "Mármol de ejemplo", product_type: "placa", unit_code: "M2" };
  it("una placa exige material, acabado, origen y espesor", () => {
    const r = productSchema.safeParse(base);
    expect(r.success).toBe(false);
    const paths = r.error?.issues.map((i) => i.path[0]);
    expect(paths).toEqual(expect.arrayContaining(["material", "finish", "origin", "thickness_mm"]));
  });
  it("placa completa pasa y convierte números y vacíos", () => {
    const r = productSchema.safeParse({ ...base, material: "Mármol", finish: "Pulido", origin: "Italia", thickness_mm: "20", color: "" });
    expect(r.success).toBe(true);
    expect(r.data?.thickness_mm).toBe(20);
    expect(r.data?.color).toBeUndefined();
  });
  it("un accesorio no exige atributos de piedra", () => {
    expect(productSchema.safeParse({ sku: "ACC-1", name: "Llave", product_type: "accesorio", unit_code: "PZA" }).success).toBe(true);
  });
  it("rechaza espesor negativo", () => {
    expect(productSchema.safeParse({ ...base, material: "M", finish: "P", origin: "I", thickness_mm: "-2" }).success).toBe(false);
  });
});

describe("alta de placa", () => {
  const base = { serial: "S-1", product_id: UUID, warehouse_id: UUID };
  it("en m² pide medidas; en piezas pide cantidad", () => {
    const placa = stockUnitSchema.parse({ ...base, length_cm: "320", width_cm: "190" });
    expect(quantityError("M2", placa)).toBeNull();
    expect(quantityError("M2", stockUnitSchema.parse(base))).toMatch(/largo y ancho/);
    expect(quantityError("PZA", stockUnitSchema.parse({ ...base, qty: "4" }))).toBeNull();
    expect(quantityError("PZA", stockUnitSchema.parse(base))).toMatch(/cantidad/);
  });
  it("vacíos opcionales no rompen y la fecha se valida", () => {
    expect(stockUnitSchema.safeParse({ ...base, location_id: "", received_on: "" }).success).toBe(true);
    expect(stockUnitSchema.safeParse({ ...base, received_on: "11/11/2026" }).success).toBe(false);
  });
});

describe("friendlyDbError", () => {
  it("traduce duplicados y permisos", () => {
    expect(friendlyDbError({ code: "23505", message: 'duplicate key value violates unique constraint "stock_units_serial_key"' })).toMatch(/serie/);
    expect(friendlyDbError({ code: "42501", message: "No tienes permiso para mover inventario." })).toMatch(/permiso/);
  });
  it("respeta los mensajes en español de las funciones del ERP", () => {
    expect(friendlyDbError({ code: "23514", message: "La ubicación no pertenece a ese almacén." })).toBe("La ubicación no pertenece a ese almacén.");
    expect(friendlyDbError({ code: "23514", message: 'new row violates check constraint "x"' })).toBe("Algún valor está fuera de lo permitido.");
  });
});

describe("generador de SKU", () => {
  it("arma el código base de 12 dígitos en el orden del generador", async () => {
    const { skuBase } = await import("./inventory");
    expect(skuBase({ sku_material: "01", sku_origin: "101", sku_supplier: "011", sku_finish: "05", sku_format: "01" })).toBe("011010110501");
    expect(skuBase({ sku_material: "01", sku_origin: "101" })).toBeNull();
    expect(skuBase({ sku_material: "1", sku_origin: "101", sku_supplier: "011", sku_finish: "05", sku_format: "01" })).toBeNull();
  });
  it("un producto nuevo sin SKU exige las 5 partes", () => {
    const r = productSchema.safeParse({ name: "Nuevo", product_type: "accesorio", unit_code: "PZA", sku_material: "14" });
    expect(r.success).toBe(false);
    const parts = { name: "Nuevo", product_type: "accesorio", unit_code: "PZA", sku_material: "14", sku_origin: "104", sku_supplier: "025", sku_finish: "15", sku_format: "04" };
    // Como SPS, también pide la clave SAT (ADR-117).
    const noSat = productSchema.safeParse(parts);
    expect(noSat.success).toBe(false);
    expect(noSat.error?.issues.map((i) => i.path[0])).toEqual(["sat_product_key"]);
    expect(productSchema.safeParse({ ...parts, sat_product_key: "1111160" }).success).toBe(false);
    expect(productSchema.safeParse({ ...parts, sat_product_key: "11111605" }).success).toBe(true);
  });

  it("un producto existente (con SKU) no exige la clave SAT", () => {
    expect(productSchema.safeParse({ sku: "011010110501002", name: "Existente", product_type: "accesorio", unit_code: "PZA" }).success).toBe(true);
  });
});
