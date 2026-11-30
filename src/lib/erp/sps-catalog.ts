/**
 * Importación del catálogo de productos desde Stone Profit (SPS).
 *
 * SPS exporta el catálogo como un «.xls» que en realidad es una página HTML con una tabla. Se aceptan dos reportes:
 * - Inventory → Product Catalogue → All Products → Export to Excel (columnas «Item Name», «Type/Form», …).
 * - Export Products (reporte completo: «Product Name», «Type», «Finish», «Thickness», «Safety Stock», …).
 *
 * El SKU de SPS es la llave: importar el mismo archivo dos veces no duplica nada (se actualiza por SKU).
 * Este módulo no toca la base de datos: lee el archivo, convierte cada fila y arma la vista previa.
 */
import { FINISHES, PRODUCT_TYPES, STOCK_KINDS, templateByCode } from "./import/templates";
import { mapValue, norm, toNumber, toText, toThicknessMm } from "./import/parse";
import type { ProductType, StockKind } from "./inventory";

export type SpsProduct = {
  sku: string;
  name: string;
  aliases: string[];
  product_type: ProductType;
  stock_kind: StockKind;
  unit_code: "M2" | "PZA";
  category: string | null;
  material: string | null;
  collection: string | null;
  finish: string | null;
  origin: string | null;
  thickness_mm: number | null;
  default_length_cm: number | null;
  default_width_cm: number | null;
  color: string | null;
  sps_supplier_name: string | null;
  reorder_min_qty: number | null;
  notes: string | null;
};

export type SpsIssue = { row: number; sku: string | null; message: string };

export type SpsParseResult = {
  report: "lista" | "completo" | null;
  products: SpsProduct[];
  /** Filas que no se pueden importar (sin SKU, sin nombre, tipo desconocido). */
  errors: SpsIssue[];
  /** Filas que se importan pero conviene revisar (SKU repetido en el archivo, tipo inferido). */
  warnings: SpsIssue[];
};

// ---------------------------------------------------------------------------
// Lectura del archivo
// ---------------------------------------------------------------------------
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** «CaÃ±o» → «Caño» cuando el texto UTF-8 se leyó como Latin-1. Si no aplica, regresa el texto igual. */
export function fixMojibake(s: string): string {
  if (!/[ÃÂ][\u0080-ÿ]/.test(s)) return s;
  const bytes = new Uint8Array([...s].map((c) => c.charCodeAt(0)));
  if (bytes.some((_, i) => s.charCodeAt(i) > 255)) return s;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return s;
  }
}

const cellText = (html: string) =>
  fixMojibake(decodeEntities(html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")))
    .replace(/\s+/g, " ")
    .trim();

/**
 * Filas de la tabla de datos: busca el renglón de encabezados que tenga «SKU» y un nombre de producto,
 * y toma los renglones siguientes con el mismo número de celdas.
 */
export function readSpsTable(html: string): { headers: string[]; rows: string[][] } | null {
  const trs = html.match(/<tr[\s>][\s\S]*?<\/tr>/gi) ?? [];
  let headers: string[] | null = null;
  const rows: string[][] = [];
  for (const tr of trs) {
    const cells = [...tr.matchAll(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map((m) => cellText(m[2]));
    if (!headers) {
      const keys = cells.map(norm);
      if (keys.includes("sku") && (keys.includes("item name") || keys.includes("product name"))) headers = cells;
      continue;
    }
    if (cells.length !== headers.length) continue;
    if (cells.every((c) => c === "")) continue;
    rows.push(cells);
  }
  return headers ? { headers, rows } : null;
}

// ---------------------------------------------------------------------------
// Conversión
// ---------------------------------------------------------------------------
/** Encabezado del ERP → posibles encabezados en los reportes de SPS. */
const COLUMNS = {
  name: ["Item Name", "Product Name"],
  sku: ["SKU"],
  kind: ["Kind"],
  type: ["Type/Form", "Type"],
  category: ["Category"],
  subcategory: ["SubCategory", "Sub Category"],
  group: ["Group", "Groups"],
  origin: ["Origin"],
  supplier: ["Pref.Supplier", "Preferred Supplier"],
  notes: ["Notes"],
  alternate: ["Alternate Name"],
  finish: ["Finish"],
  thickness: ["Thickness"],
  color: ["Base Colors"],
  length: ["Default Length"],
  width: ["Default Width"],
  safety: ["Safety Stock"],
} as const;
type Col = keyof typeof COLUMNS;

const ORIGINS: Record<string, string> = {
  Mexico: "México",
  China: "China",
  Italy: "Italia",
  Brazil: "Brasil",
  Turkey: "Turquía",
  Spain: "España",
  Oman: "Omán",
  India: "India",
  Grecia: "Grecia",
  Greece: "Grecia",
  Portugal: "Portugal",
  Egypt: "Egipto",
  Iran: "Irán",
  Vietnam: "Vietnam",
  USA: "Estados Unidos",
};
const SUBCATEGORIES: Record<string, string> = { Marble: "Mármol", Granite: "Granito", Quartzite: "Cuarcita", Onyx: "Ónix", Travertine: "Travertino", Limestone: "Piedra caliza" };
const CATEGORIES: Record<string, string> = { "Natural Stone": "Piedra natural", Quartz: "Cuarzo" };

/** Material deducido del nombre cuando SPS no trae subcategoría. El orden importa (lo más específico primero). */
const MATERIAL_BY_NAME: [RegExp, string][] = [
  [/travert/i, "Travertino"],
  [/quartzite|cuarcita|quatzite/i, "Cuarcita"],
  [/quartz|cuarzo/i, "Cuarzo"],
  [/granit/i, "Granito"],
  [/onyx|[oó]nix/i, "Ónix"],
  [/limestone|caliza/i, "Piedra caliza"],
  [/porcel|\bporc\b/i, "Porcelanato"],
  [/\bduela\b/i, "Madera de ingeniería"],
  [/cantera/i, "Cantera"],
  [/marble|m[aá]rmol/i, "Mármol"],
];

/** Acabado deducido del nombre (solo placas y tiles). */
const FINISH_BY_NAME: [RegExp, string][] = [
  [/polish|pulid/i, "Pulido"],
  [/honed|apomaz/i, "Apomazado"],
  [/leather|piel/i, "Leather"],
  [/sand ?blast|arenad/i, "Arenado"],
  [/bush ?ham+er|abujard|martelin/i, "Abujardado"],
  [/brushed|cepillad/i, "Cepillado"],
  [/spazzolat/i, "Spazzolato"],
  [/flamead|flamed/i, "Flameado"],
  [/acanalad|flut+ed/i, "Acanalado"],
  [/\bmate?\b|\bmatte\b/i, "Mate"],
  [/\bnatural\b/i, "Natural"],
];

/** «2CM», «1.8CM», «17 mm» dentro del nombre → mm. No confunde medidas tipo «60X120». */
export function thicknessFromName(name: string): number | null {
  const m = name.replace(",", ".").match(/(?:^|[^\dx×.])(\d{1,2}(?:\.\d)?)\s*(cm|mm)\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  const mm = m[2].toLowerCase() === "cm" ? Math.round(n * 10) : Math.round(n);
  return mm >= 5 && mm <= 60 ? mm : null;
}

/** «60X120» → largo 120, ancho 60 (cm). «60xLL» (largo libre) no da medida. */
export function sizeFromName(name: string): { length: number; width: number } | null {
  const m = name.match(/(?:^|\D)(\d{2,3})\s*[xX×]\s*(\d{2,3})(?!\d)/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return { length: Math.max(a, b), width: Math.min(a, b) };
}

/** «NOMBRE AKA: OTRO NOMBRE» → nombre y alias. */
export function splitAka(raw: string): { name: string; aliases: string[] } {
  const [first, ...rest] = raw.split(/\s+AKA:\s*/i);
  const aliases = rest.map((r) => r.trim()).filter((r) => r && norm(r) !== norm(first));
  return { name: first.trim(), aliases };
}

/** Llave para detectar duplicados que solo cambian en mayúsculas, acentos, espacios o signos. */
export const nameKey = (s: string) => norm(s).replace(/[^a-z0-9]/g, "");

const first = <T>(pairs: [RegExp, T][], text: string): T | null => pairs.find(([re]) => re.test(text))?.[1] ?? null;

export function parseSpsCatalog(html: string): SpsParseResult {
  const table = readSpsTable(html);
  if (!table) return { report: null, products: [], errors: [], warnings: [] };

  const keys = table.headers.map(norm);
  const index = Object.fromEntries(
    (Object.keys(COLUMNS) as Col[]).map((c) => [c, COLUMNS[c].map((h) => keys.indexOf(norm(h))).find((i) => i >= 0) ?? -1]),
  ) as Record<Col, number>;
  const report = keys.includes("item name") ? "lista" : "completo";

  const products: SpsProduct[] = [];
  const errors: SpsIssue[] = [];
  const warnings: SpsIssue[] = [];
  const bySku = new Map<string, number>();

  table.rows.forEach((cells, i) => {
    const row = i + 2; // renglón como lo vería en Excel (1 = encabezados)
    const get = (c: Col) => (index[c] >= 0 ? toText(cells[index[c]]) : null);

    const sku = get("sku");
    const rawName = get("name");
    if (!sku) return void errors.push({ row, sku: null, message: `Sin SKU${rawName ? ` (${rawName})` : ""}` });
    if (!rawName) return void errors.push({ row, sku, message: "Sin nombre" });
    if (sku.length > 60) return void errors.push({ row, sku, message: "SKU de más de 60 caracteres" });

    const type = (mapValue(get("type"), PRODUCT_TYPES) ?? null) as ProductType | null;
    if (!type) return void errors.push({ row, sku, message: `Tipo «${get("type") ?? "vacío"}» desconocido` });
    const kind = (mapValue(get("kind"), STOCK_KINDS) ?? "sobre_pedido") as StockKind;
    if (!get("kind")) warnings.push({ row, sku, message: "Sin «Kind»: se toma como sobre pedido" });

    const { name, aliases } = splitAka(rawName);
    const alternate = get("alternate");
    if (alternate && nameKey(alternate) !== nameKey(name) && !aliases.some((a) => nameKey(a) === nameKey(alternate))) aliases.push(alternate);

    const isStone = type === "placa" || type === "tile";
    const sub = mapValue(get("subcategory"), SUBCATEGORIES) ?? get("subcategory");
    const material = isStone || type === "tarja" ? sub ?? first(MATERIAL_BY_NAME, rawName) : sub;
    const finish = isStone ? mapValue(get("finish"), FINISHES) ?? get("finish") ?? first(FINISH_BY_NAME, rawName) : get("finish");
    const thicknessText = get("thickness");
    const thickness = thicknessText ? toThicknessMm(thicknessText) : isStone ? thicknessFromName(rawName) : null;
    const size = type === "tile" ? sizeFromName(rawName) : null;
    const origin = get("origin");
    const notes = [get("notes"), /descontinuad/i.test(sku) ? "SPS lo marca como descontinuado." : null].filter(Boolean).join(" ") || null;

    const product: SpsProduct = {
      sku,
      name: name.slice(0, 200),
      aliases: aliases.map((a) => a.slice(0, 200)).slice(0, 10),
      product_type: type,
      stock_kind: kind,
      unit_code: isStone ? "M2" : "PZA",
      category: mapValue(get("category"), CATEGORIES) ?? get("category"),
      material,
      collection: get("group"),
      finish,
      origin: origin ? mapValue(origin, ORIGINS) ?? origin : null,
      thickness_mm: thickness && thickness > 0 ? thickness : null,
      default_length_cm: toNumber(get("length")) || size?.length || null,
      default_width_cm: toNumber(get("width")) || size?.width || null,
      color: get("color"),
      sps_supplier_name: get("supplier"),
      reorder_min_qty: toNumber(get("safety")) || null,
      notes,
    };

    const seen = bySku.get(sku);
    if (seen !== undefined) {
      warnings.push({ row, sku, message: "SKU repetido en el archivo: se usa la última fila" });
      products[seen] = product;
    } else {
      bySku.set(sku, products.length);
      products.push(product);
    }
  });

  return { report, products, errors, warnings };
}

// ---------------------------------------------------------------------------
// Vista previa contra lo que ya está en el catálogo
// ---------------------------------------------------------------------------
export type ExistingProduct = { sku: string; name: string } & Partial<Record<keyof SpsProduct, unknown>>;

/** Campos que la importación actualiza. Los que se capturan en MAYA (precio, notas, mínimo) no se pisan. */
export const SPS_FIELDS = [
  "name", "aliases", "product_type", "stock_kind", "category", "material", "collection", "finish", "origin",
  "thickness_mm", "default_length_cm", "default_width_cm", "color", "sps_supplier_name", "reorder_min_qty", "notes",
] as const;

/**
 * Datos deducidos del nombre o que también se capturan en MAYA: solo llenan el campo si está vacío
 * (si alguien lo corrigió en MAYA, se respeta).
 */
export const FILL_ONLY = new Set<string>(["material", "finish", "thickness_mm", "default_length_cm", "default_width_cm", "color", "reorder_min_qty", "notes"]);

const same = (a: unknown, b: unknown) => {
  const x = Array.isArray(a) ? JSON.stringify(a) : a ?? null;
  const y = Array.isArray(b) ? JSON.stringify(b) : b ?? null;
  return typeof x === "number" || typeof y === "number" ? Number(x) === Number(y) : x === y;
};

export type SpsPreview = {
  nuevos: SpsProduct[];
  actualizados: { product: SpsProduct; changes: string[] }[];
  sinCambios: number;
  /** Mismo nombre que otro producto con SKU distinto: no se bloquea, pero conviene revisarlo. */
  posiblesDuplicados: { sku: string; name: string; with: string }[];
};

/**
 * Qué pasaría al importar. Debe coincidir con la regla de la base de datos (`erp_import_products`):
 * los datos que vienen de SPS reemplazan; los deducidos del nombre (material, acabado, espesor, medida) solo llenan vacíos.
 */
export function previewImport(products: SpsProduct[], existing: ExistingProduct[]): SpsPreview {
  const bySku = new Map(existing.map((p) => [p.sku, p]));
  const byName = new Map<string, string>();
  for (const p of existing) byName.set(nameKey(p.name), p.sku);

  const preview: SpsPreview = { nuevos: [], actualizados: [], sinCambios: 0, posiblesDuplicados: [] };
  const fileNames = new Map<string, string>();

  for (const p of products) {
    const key = nameKey(p.name);
    const twin = byName.get(key) ?? fileNames.get(key);
    if (twin && twin !== p.sku) preview.posiblesDuplicados.push({ sku: p.sku, name: p.name, with: twin });
    if (!fileNames.has(key)) fileNames.set(key, p.sku);

    const current = bySku.get(p.sku);
    if (!current) {
      preview.nuevos.push(p);
      continue;
    }
    const changes = SPS_FIELDS.filter((f) => {
      const incoming = p[f];
      if (incoming === null || (Array.isArray(incoming) && !incoming.length)) return false;
      if (FILL_ONLY.has(f) && current[f] !== null && current[f] !== undefined) return false;
      return !same(current[f], incoming);
    });
    if (changes.length) preview.actualizados.push({ product: p, changes });
    else preview.sinCambios++;
  }
  return preview;
}

/**
 * Calidad de datos con las mismas revisiones de la plantilla «productos» (Fase 0) que usará la importación
 * definitiva (Fase 6): así lo que se ve aquí es lo mismo que medirá «Avance del ERP».
 * El precio de lista se revisa aparte (viene en la lista de precios, no en el catálogo).
 */
export function catalogQuality(products: SpsProduct[]): { code: string; label: string; skus: string[] }[] {
  const checks = (templateByCode("productos")?.checks ?? []).filter((c) => c.code !== "placa_sin_precio");
  return checks
    .map((c) => ({ code: c.code, label: c.label, skus: products.filter((p) => c.test(p as unknown as Record<string, unknown>)).map((p) => p.sku) }))
    .filter((r) => r.skus.length > 0);
}
