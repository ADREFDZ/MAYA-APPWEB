import { describe, expect, it } from "vitest";
import type { SpsProduct } from "./sps-catalog";
import { fixMojibake, nameKey, parseSpsCatalog, previewImport, sizeFromName, splitAka, thicknessFromName } from "./sps-catalog";

// Estructura real del reporte «All Products» de SPS (HTML con extensión .xls); los datos son de prueba.
const HEAD = ["Item Name", "SKU", "Kind", "Type/Form", "Category", "SubCategory", "Group", "Origin", "Price Range", "Pref.Supplier", "Status", "Notes"];
const tr = (cells: string[], tag = "td") => `<tr>\n${cells.map((c) => `<${tag} >${c}</${tag}>`).join("\n")}\n</tr>`;
const file = (rows: string[][]) =>
  `<html><body><table width=800><tr><td>menú</td></tr></table><table><tr><td><html><body><table>${tr(HEAD, "th align=left")
    .replace(/<\/th align=left>/g, "</th>")}${rows.map((r) => tr(r)).join("")}</table></body></html></td></tr></table></body></html>`;

describe("lectura del Excel de SPS", () => {
  const html = file([
    ["ARABESCATO GRIGIO HONED AKA: ARABESCATO GRIGIO HONED IT", "011010110501002", "Stock", "SLAB", "Natural Stone", "Marble", "", "Italy", "", "PAYANINI s.r.l.", "", ""],
    ["Deva Beige Bushhamered 40x40 2cm", "011060230702", "Stock", "TILE", "Natural Stone", "", "", "China", "", "", "", ""],
    ["CASABLANCA MATE 60X120 PORC RECT", "071040071502011", "Non Stock", "TILE", "", "", "", "Mexico", "", "", "", ""],
    ["Rsm16702 Caño Cromo De Pared Para Bañera", "RSM16702", "Non Stock", "ACCESORIES", "", "", "ACCESORIOS", "", "", "ACABADOS DE LA BAHIA", "", ""],
    ["Beige Travertine Sink", "011060010504", "Non Stock", "Sink", "Natural Stone", "Marble", "", "", "", "", "", ""],
    ["MARBLE SAMPLES", "SAMPLE", "Supplies", "TILE", "", "", "", "", "", "", "", ""],
    ["Llave descontinuada", "RSM6403DESCONTINUADA", "Non Stock", "ACCESORIES", "", "", "", "", "", "", "", ""],
    ["Sin SKU", "", "Stock", "SLAB", "", "", "", "", "", "", "", ""],
    ["Cosa rara", "X-1", "Stock", "FURNITURE", "", "", "", "", "", "", "", ""],
    ["Arabescato Grigio Honed", "011010110501002", "Stock", "SLAB", "Natural Stone", "Marble", "", "Italy", "", "", "", ""],
  ]);
  const r = parseSpsCatalog(html);

  it("encuentra la tabla dentro del HTML y respeta los ceros a la izquierda del SKU", () => {
    expect(r.report).toBe("lista");
    expect(r.products.map((p) => p.sku)).toContain("011060230702");
  });

  it("convierte tipo, existencia, unidad, material, origen y colección", () => {
    const placa = r.products.find((p) => p.sku === "011010110501002")!;
    expect(placa).toMatchObject({ product_type: "placa", stock_kind: "existencia", unit_code: "M2", material: "Mármol", origin: "Italia", category: "Piedra natural", finish: "Apomazado" });
    const tile = r.products.find((p) => p.sku === "011060230702")!;
    expect(tile).toMatchObject({ product_type: "tile", finish: "Abujardado", thickness_mm: 20, default_length_cm: 40, default_width_cm: 40 });
    const porc = r.products.find((p) => p.sku === "071040071502011")!;
    expect(porc).toMatchObject({ stock_kind: "sobre_pedido", material: "Porcelanato", finish: "Mate", default_length_cm: 120, default_width_cm: 60, origin: "México" });
    const llave = r.products.find((p) => p.sku === "RSM16702")!;
    expect(llave).toMatchObject({ product_type: "accesorio", unit_code: "PZA", collection: "ACCESORIOS", sps_supplier_name: "ACABADOS DE LA BAHIA", name: "Rsm16702 Caño Cromo De Pared Para Bañera" });
    expect(r.products.find((p) => p.sku === "011060010504")).toMatchObject({ product_type: "tarja", unit_code: "PZA" });
    expect(r.products.find((p) => p.sku === "SAMPLE")).toMatchObject({ stock_kind: "insumo" });
    expect(r.products.find((p) => p.sku === "RSM6403DESCONTINUADA")?.notes).toMatch(/descontinuado/);
  });

  it("filas sin SKU o con tipo desconocido no se importan", () => {
    expect(r.errors.map((e) => e.message)).toEqual(["Sin SKU (Sin SKU)", "Tipo «FURNITURE» desconocido"]);
  });

  it("un SKU repetido en el archivo queda una sola vez (la última fila)", () => {
    expect(r.products.filter((p) => p.sku === "011010110501002")).toHaveLength(1);
    expect(r.products.find((p) => p.sku === "011010110501002")?.name).toBe("Arabescato Grigio Honed");
    expect(r.warnings).toHaveLength(1);
  });

  it("archivo que no es de SPS", () => {
    expect(parseSpsCatalog("<table><tr><td>hola</td></tr></table>")).toMatchObject({ report: null, products: [] });
  });
});

describe("ayudas", () => {
  it("alias, espesor, medida y acentos", () => {
    expect(splitAka("ARETUSA POLISHED AKA: ARETUSA POLISHED GR")).toEqual({ name: "ARETUSA POLISHED", aliases: ["ARETUSA POLISHED GR"] });
    expect(splitAka("Giselle AKA: giselle")).toEqual({ name: "Giselle", aliases: [] });
    expect(thicknessFromName("EMPERADOR DARK HONED 1.8 CM")).toBe(18);
    expect(thicknessFromName("GISELLE HONED 17MM")).toBe(17);
    expect(thicknessFromName("BASTILLE 60X120 PORCELANICO")).toBeNull();
    expect(sizeFromName("Apolo Quatzite pulido 60xLL")).toBeNull();
    expect(sizeFromName("Caravita Platinum 60x120 cm Mate")).toEqual({ length: 120, width: 60 });
    expect(fixMojibake("CaÃ±o Cromo")).toBe("Caño Cromo");
    expect(fixMojibake("Querétaro")).toBe("Querétaro");
    expect(nameKey("Arabescato  Grigio-Honed.")).toBe(nameKey("ARABESCATO GRIGIO HONED"));
  });
});

describe("vista previa: no duplica", () => {
  const base = parseSpsCatalog(
    file([
      ["Calacatta Oro Polished 2cm", "A-1", "Stock", "SLAB", "Natural Stone", "Marble", "", "Italy", "", "", "", ""],
      ["Taj Mahal Leather", "A-2", "Stock", "SLAB", "Natural Stone", "Quartzite", "", "Brazil", "", "", "", ""],
      ["Taj Mahal Leather.", "A-9", "Stock", "SLAB", "Natural Stone", "Quartzite", "", "Brazil", "", "", "", ""],
    ]),
  ).products;

  it("separa nuevos, actualizados y sin cambios por SKU", () => {
    const existing = [
      { sku: "A-1", name: "Calacatta Oro Polished 2cm", product_type: "placa", stock_kind: "existencia", category: "Piedra natural", material: "Mármol", finish: "Pulido", origin: "Italia", thickness_mm: 20, aliases: [] },
      { sku: "A-2", name: "Taj Mahal", product_type: "placa", stock_kind: "existencia", material: "Cuarcita", finish: "Leather", origin: "Brasil", category: "Piedra natural", aliases: [] },
    ];
    const pv = previewImport(base, existing);
    expect(pv.nuevos.map((p) => p.sku)).toEqual(["A-9"]);
    expect(pv.sinCambios).toBe(1);
    expect(pv.actualizados).toEqual([expect.objectContaining({ changes: ["name"] })]);
    expect(pv.posiblesDuplicados).toEqual([{ sku: "A-9", name: "Taj Mahal Leather.", with: "A-2" }]);
  });

  it("lo deducido del nombre no pisa lo que alguien corrigió en MAYA", () => {
    const existing = [{ sku: "A-1", name: "Calacatta Oro Polished 2cm", product_type: "placa", stock_kind: "existencia", category: "Piedra natural", material: "Mármol", finish: "Apomazado", origin: "Italia", thickness_mm: 30, aliases: [] }];
    const pv = previewImport([base[0]], existing);
    expect(pv.sinCambios).toBe(1);
  });
});

describe("estado por existencia (sin activo/inactivo)", async () => {
  const { stockState } = await import("./inventory");
  it("con existencia, por resurtir, sin existencia y sobre pedido", () => {
    expect(stockState({ stock_kind: "existencia" }, 12.5)).toBe("con_existencia");
    expect(stockState({ stock_kind: "existencia", reorder_min_qty: 20 }, 12.5)).toBe("por_resurtir");
    expect(stockState({ stock_kind: "existencia", reorder_min_qty: "20" }, 0)).toBe("por_resurtir");
    expect(stockState({ stock_kind: "existencia" }, 0)).toBe("sin_existencia");
    expect(stockState({ stock_kind: "sobre_pedido" }, null)).toBe("sobre_pedido");
    expect(stockState({ stock_kind: "sobre_pedido" }, 3)).toBe("con_existencia");
  });
});

describe("catalogQuality", () => {
  it("usa las revisiones de la plantilla de productos", async () => {
    const { catalogQuality } = await import("./sps-catalog");
    const base: SpsProduct = { sku: "A1", name: "X", aliases: [], product_type: "placa", stock_kind: "existencia", unit_code: "M2", category: null, material: null, collection: null, finish: null, origin: "Italia", thickness_mm: 20, default_length_cm: null, default_width_cm: null, color: null, sps_supplier_name: null, reorder_min_qty: null, notes: null };
    const r = catalogQuality([{ ...base }, { ...base, sku: "A2", finish: "Pulido" }, { ...base, sku: "T1", product_type: "tile" }]);
    expect(r).toEqual([{ code: "placa_sin_acabado", label: "Placa sin acabado", skus: ["A1"] }]);
  });
});
