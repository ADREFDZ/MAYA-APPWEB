/**
 * Lee el Excel de «Price List» que descarga SPS (Lists → Items → Price List → Excel). Ese .xls en realidad es
 * una tabla HTML con columnas Name, SKU, Category, SubCategory, Type, Kind, Price Range, Group, Pref.Supplier y
 * Retail («Mx$4,756.1600»). Devuelve SKU y precio en MXN; omite precios en 0 o vacíos.
 */
export type SpsPriceRow = { sku: string; name: string; price: number };

const decode = (s: string) =>
  s
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();

export function parseSpsMoney(v: string): number | null {
  const n = Number(v.replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) && v.trim() !== "" ? n : null;
}

export function parseSpsPriceList(html: string): { rows: SpsPriceRow[]; total: number; error?: string } {
  const trs = html.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  let skuIdx = -1, retailIdx = -1, nameIdx = -1, total = 0;
  const rows: SpsPriceRow[] = [];
  for (const tr of trs) {
    const cells = (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) ?? []).map(decode);
    if (skuIdx < 0) {
      const lower = cells.map((c) => c.toLowerCase());
      if (lower.includes("sku") && lower.some((c) => c === "retail" || c === "price")) {
        skuIdx = lower.indexOf("sku");
        retailIdx = lower.findIndex((c) => c === "retail" || c === "price");
        nameIdx = lower.indexOf("name");
      }
      continue;
    }
    if (cells.length <= Math.max(skuIdx, retailIdx)) continue;
    const sku = cells[skuIdx];
    if (!sku) continue;
    total++;
    const price = parseSpsMoney(cells[retailIdx]);
    if (price && price > 0) rows.push({ sku, name: nameIdx >= 0 ? cells[nameIdx] : "", price });
  }
  if (skuIdx < 0) return { rows: [], total: 0, error: "No es el archivo de Price List de SPS (no encontré las columnas SKU y Retail)." };
  return { rows, total };
}
