import { describe, expect, it } from "vitest";
import { parseSpsStock, previewStockImport } from "./sps-inventory";
import { readXlsxFirstSheet } from "./xlsx-lite";
import { SPS_STOCK_XLSX_BASE64 } from "./sps-inventory.fixture";

const bytes = Uint8Array.from(atob(SPS_STOCK_XLSX_BASE64), (c) => c.charCodeAt(0));

describe("inventario por placa desde SPS", async () => {
  const table = await readXlsxFirstSheet(bytes.buffer);
  const parsed = parseSpsStock(table);

  it("lee el .xlsx (textos con acentos y &, números y fechas)", () => {
    expect(table[0]).toContain("Serial #");
    expect(table[1][0]).toBe("MÁRMOL DE PRUEBA & CÍA");
  });

  it("convierte cada serie y descarta cantidades en cero o negativas y el renglón de totales", () => {
    expect(parsed.ok).toBe(true);
    expect(parsed.rows.map((r) => r.serial)).toEqual(["900-1", "901-1", "902-1"]);
    expect(parsed.rows[0]).toMatchObject({ sku: "0001", block: "B1", bundle: "2", supplier_ref: "43", barcode: "MSI1", received_on: "2025-02-28", qty: 6.5, unit_code: "M2", fob_value: 100.5, landed_value: 130.25 });
    expect(parsed.rows[1]).toMatchObject({ unit_code: "PZA", qty: 3, received_on: null });
    expect(parsed.errors).toEqual([expect.objectContaining({ serial: "900-2", message: expect.stringMatching(/cero o negativa/) })]);
  });

  it("vista previa: nuevas, sin cambios, ajuste de cantidad, unidad distinta y placas solo en MAYA", () => {
    const catalog = [{ sku: "0001", unit_code: "M2" }, { sku: "0002", unit_code: "PZA" }, { sku: "0003", unit_code: "M2" }];
    const existing = [
      { serial: "900-1", sku: "0001", qty_on_hand: "6.5000", block: "B1", bundle: "2", barcode: "MSI1", received_on: "2025-02-28", supplier_ref: "43" },
      { serial: "901-1", sku: "0002", qty_on_hand: 5, block: null, bundle: null, barcode: "MSI3", received_on: null, supplier_ref: null },
      { serial: "800-9", sku: "0001", qty_on_hand: 4.2, block: null, bundle: null, barcode: null, received_on: null, supplier_ref: null },
    ];
    const pv = previewStockImport(parsed.rows, catalog, existing);
    expect(pv.sinCambios).toBe(1);
    expect(pv.actualizadas).toEqual([{ row: expect.objectContaining({ serial: "901-1" }), changes: ["Cantidad 5 → 3"] }]);
    expect(pv.rechazadas.map((r) => r.serial)).toEqual(["902-1"]);
    expect(pv.soloEnMaya.map((u) => u.serial)).toEqual(["800-9"]);
    expect(pv.totales).toMatchObject({ m2: 6.5, piezas: 3, placas: 2 });
  });

  it("archivo que no es el reporte", () => {
    expect(parseSpsStock([["hola"]]).ok).toBe(false);
  });
});
