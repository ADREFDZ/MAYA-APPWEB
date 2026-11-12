/**
 * Importación del inventario por placa desde SPS: reporte «151 · Inventory Instock Valuation (as of)», en Detail.
 * Trae una fila por serie (placa o lote) con bloque, bundle, número del proveedor, código, fecha de recepción,
 * cantidad, unidad y valores FOB y aterrizado del lote completo en moneda local (MXN).
 *
 * La serie es la llave: importar el mismo reporte otra vez no duplica placas; si la cantidad cambió en SPS,
 * la base de datos registra un ajuste en la bitácora para igualarla (la existencia nunca se edita a mano).
 * Este módulo no toca la base de datos: convierte filas y arma la vista previa.
 */
import { norm, toDate, toNumber, toText } from "./import/parse";

export type SpsStockRow = {
  serial: string;
  sku: string;
  product_name: string;
  block: string | null;
  bundle: string | null;
  supplier_ref: string | null;
  barcode: string | null;
  received_on: string | null;
  qty: number;
  unit_code: "M2" | "PZA";
  fob_value: number | null;
  landed_value: number | null;
};

export type StockIssue = { row: number; serial: string | null; sku: string | null; message: string };
export type SpsStockParse = { ok: boolean; rows: SpsStockRow[]; errors: StockIssue[] };

const COLUMNS = {
  item: ["Item", "Product"],
  sku: ["SKU"],
  serial: ["Serial #", "Serial#"],
  block: ["Block"],
  bundle: ["Bundle"],
  supp: ["Supp Num"],
  barcode: ["Barcode", "BarcodeID"],
  received: ["Received Date"],
  qty: ["Qty on Hand", "Instock Qty"],
  units: ["Units"],
  fob: ["FOB Value"],
  landed: ["Landed Value"],
} as const;
type Col = keyof typeof COLUMNS;

const UNITS: Record<string, "M2" | "PZA"> = { SQM: "M2", M2: "M2", PC: "PZA", PCS: "PZA", EA: "PZA", PZA: "PZA" };

/** «2.0000» → «2»; los números de bundle/bloque que SPS guarda como número no deben verse con decimales. */
const cleanCode = (v: string | null) => (v && /^\d+\.0+$/.test(v) ? v.replace(/\.0+$/, "") : v);
const money = (v: string | null) => {
  const n = toNumber(v);
  return n !== null && n >= 0 ? Math.round(n * 100) / 100 : null;
};

export function parseSpsStock(table: string[][]): SpsStockParse {
  const headerAt = table.findIndex((r) => {
    const k = r.map((c) => norm(String(c ?? "")));
    return k.includes("sku") && (k.includes("serial #") || k.includes("serial#"));
  });
  if (headerAt < 0) return { ok: false, rows: [], errors: [] };
  const keys = table[headerAt].map((c) => norm(String(c ?? "")));
  const idx = Object.fromEntries(
    (Object.keys(COLUMNS) as Col[]).map((c) => [c, COLUMNS[c].map((h) => keys.indexOf(norm(h))).find((i) => i >= 0) ?? -1]),
  ) as Record<Col, number>;

  const rows: SpsStockRow[] = [];
  const errors: StockIssue[] = [];
  const seen = new Set<string>();

  table.slice(headerAt + 1).forEach((cells, i) => {
    const row = headerAt + i + 2;
    const get = (c: Col) => (idx[c] >= 0 ? toText(cells[idx[c]]) : null);
    const serial = get("serial");
    const sku = get("sku");
    if (!serial && !sku) return; // renglón de totales o vacío
    if (!serial) return void errors.push({ row, serial, sku, message: "Sin serie" });
    if (!sku) return void errors.push({ row, serial, sku, message: "Sin SKU" });
    if (seen.has(serial)) return void errors.push({ row, serial, sku, message: "Serie repetida en el archivo" });
    const qty = toNumber(get("qty"));
    if (qty === null || qty <= 0) {
      return void errors.push({ row, serial, sku, message: qty === null ? "Sin cantidad en SPS" : `Cantidad en SPS ${qty} (cero o negativa)` });
    }
    const unit = UNITS[(get("units") ?? "").toUpperCase()];
    if (!unit) return void errors.push({ row, serial, sku, message: `Unidad «${get("units") ?? "vacía"}» desconocida` });
    seen.add(serial);

    const received = get("received");
    rows.push({
      serial: serial.slice(0, 60),
      sku,
      product_name: get("item") ?? sku,
      block: cleanCode(get("block"))?.slice(0, 60) ?? null,
      bundle: cleanCode(get("bundle"))?.slice(0, 60) ?? null,
      supplier_ref: cleanCode(get("supp"))?.slice(0, 60) ?? null,
      barcode: get("barcode")?.slice(0, 80) ?? null,
      received_on: received ? toDate(/^\d+(\.\d+)?$/.test(received) ? Number(received) : received) : null,
      qty: Math.round(qty * 10000) / 10000,
      unit_code: unit,
      fob_value: money(get("fob")),
      landed_value: money(get("landed")),
    });
  });
  return { ok: true, rows, errors };
}

// ---------------------------------------------------------------------------
// Vista previa contra el catálogo y el inventario de MAYA
// ---------------------------------------------------------------------------
export type CatalogRef = { sku: string; unit_code: string };
export type ExistingUnit = {
  serial: string;
  sku: string;
  qty_on_hand: number | string;
  block: string | null;
  bundle: string | null;
  barcode: string | null;
  received_on: string | null;
  supplier_ref: string | null;
};

const FIELD_LABEL = { block: "Bloque", bundle: "Bundle", barcode: "Código", received_on: "Fecha de recepción", supplier_ref: "Núm. proveedor" } as const;

export type StockPreview = {
  nuevas: SpsStockRow[];
  actualizadas: { row: SpsStockRow; changes: string[] }[];
  sinCambios: number;
  /** No se importan: el SKU no está en el catálogo o la unidad no coincide. */
  rechazadas: StockIssue[];
  /** Están en MAYA con existencia pero ya no en el reporte (posible venta o baja en SPS). Solo aviso. */
  soloEnMaya: ExistingUnit[];
  totales: { m2: number; piezas: number; placas: number; landed: number };
};

export function previewStockImport(rows: SpsStockRow[], catalog: CatalogRef[], existing: ExistingUnit[]): StockPreview {
  const bySku = new Map(catalog.map((p) => [p.sku, p]));
  const bySerial = new Map(existing.map((u) => [u.serial, u]));
  const pv: StockPreview = { nuevas: [], actualizadas: [], sinCambios: 0, rechazadas: [], soloEnMaya: [], totales: { m2: 0, piezas: 0, placas: 0, landed: 0 } };
  const inFile = new Set<string>();

  rows.forEach((r) => {
    inFile.add(r.serial);
    const product = bySku.get(r.sku);
    if (!product) return void pv.rechazadas.push({ row: 0, serial: r.serial, sku: r.sku, message: "El SKU no está en el catálogo: impórtalo primero" });
    if (product.unit_code !== r.unit_code) {
      return void pv.rechazadas.push({
        row: 0,
        serial: r.serial,
        sku: r.sku,
        message: `En SPS viene en ${r.unit_code === "M2" ? "m²" : "piezas"} y en el catálogo el producto está en ${product.unit_code === "M2" ? "m²" : "piezas"}: corrige la unidad del producto y vuelve a importar`,
      });
    }
    if (r.unit_code === "M2") pv.totales.m2 += r.qty;
    else pv.totales.piezas += r.qty;
    pv.totales.placas++;
    pv.totales.landed += r.landed_value ?? 0;

    const cur = bySerial.get(r.serial);
    if (!cur) return void pv.nuevas.push(r);
    const changes: string[] = [];
    if (Math.abs(Number(cur.qty_on_hand) - r.qty) > 0.00005) changes.push(`Cantidad ${Number(cur.qty_on_hand)} → ${r.qty}`);
    for (const f of Object.keys(FIELD_LABEL) as (keyof typeof FIELD_LABEL)[]) {
      if (r[f] !== null && (cur[f] ?? null) !== r[f]) changes.push(FIELD_LABEL[f]);
    }
    if (changes.length) pv.actualizadas.push({ row: r, changes });
    else pv.sinCambios++;
  });

  pv.soloEnMaya = existing.filter((u) => !inFile.has(u.serial) && Number(u.qty_on_hand) > 0);
  pv.totales.m2 = Math.round(pv.totales.m2 * 100) / 100;
  pv.totales.landed = Math.round(pv.totales.landed * 100) / 100;
  return pv;
}
