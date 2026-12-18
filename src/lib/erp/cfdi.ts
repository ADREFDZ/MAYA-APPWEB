/**
 * Lector de CFDI (XML 3.3 y 4.0) sin dependencias: sirve igual en el navegador y en el servidor.
 *
 * Solo lee atributos de los nodos que importan (Comprobante, Emisor, Receptor, Conceptos, Impuestos y el Timbre).
 * No valida el sello: el XML es la fuente de los importes, pero el servidor vuelve a leerlo antes de registrar.
 */

export type CfdiConcept = {
  key: string | null; // ClaveProdServ
  description: string;
  qty: number;
  unitPrice: number;
  amount: number; // Importe − Descuento
  taxable: boolean; // ObjetoImp 02 (o 3.3 con traslados)
  iva: number;
};

export type Cfdi = {
  uuid: string;
  version: string;
  type: string; // I, E, P, T, N
  series: string | null;
  folio: string | null;
  number: string; // serie-folio o los primeros 8 del UUID
  date: string; // YYYY-MM-DD
  currency: string;
  exchangeRate: number;
  paymentMethod: string | null; // PUE / PPD
  issuer: { rfc: string; name: string };
  receiver: { rfc: string; name: string };
  subtotal: number;
  discount: number;
  total: number;
  ivaTransferred: number;
  ivaRate: number | null; // 0.16, 0.08, 0…
  withheld: number;
  concepts: CfdiConcept[];
};

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()],
  );

/** Atributos de una etiqueta de apertura. */
function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    const name = m[1].includes(":") ? m[1].split(":").pop()! : m[1];
    out[name] = decode(m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Etiquetas de apertura con ese nombre local (con o sin prefijo). */
function tags(xml: string, local: string): string[] {
  const re = new RegExp(`<(?:[\\w-]+:)?${local}\\b[^>]*>`, "g");
  return xml.match(re) ?? [];
}

const num = (v: string | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Lee un CFDI. Devuelve null si el texto no es un CFDI timbrado. */
export function parseCfdi(xml: string): Cfdi | null {
  if (typeof xml !== "string" || xml.length > 2_000_000) return null;
  const clean = xml.replace(/<!--[\s\S]*?-->/g, "");
  const comp = tags(clean, "Comprobante")[0];
  const timbre = tags(clean, "TimbreFiscalDigital")[0];
  if (!comp || !timbre) return null;
  const c = attrs(comp);
  const uuid = (attrs(timbre).UUID ?? "").toUpperCase();
  if (!/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(uuid)) return null;
  const em = attrs(tags(clean, "Emisor")[0] ?? "");
  const re = attrs(tags(clean, "Receptor")[0] ?? "");

  // Conceptos: cada uno con sus traslados de IVA (Impuesto 002).
  const concepts: CfdiConcept[] = [];
  const block = /<(?:[\w-]+:)?Concepto\b([^>]*?)(\/>|>([\s\S]*?)<\/(?:[\w-]+:)?Concepto>)/g;
  for (const m of clean.matchAll(block)) {
    const a = attrs(`<x ${m[1]}>`);
    const inner = m[3] ?? "";
    const tr = tags(inner, "Traslado").map(attrs).filter((t) => t.Impuesto === "002" && t.TipoFactor !== "Exento");
    const iva = r2(tr.reduce((s, t) => s + num(t.Importe), 0));
    const objeto = a.ObjetoImp;
    concepts.push({
      key: a.ClaveProdServ || null,
      description: (a.Descripcion ?? "").trim().replace(/\s+/g, " "),
      qty: num(a.Cantidad) || 1,
      unitPrice: num(a.ValorUnitario),
      amount: r2(num(a.Importe) - num(a.Descuento)),
      taxable: objeto ? objeto === "02" && tr.length > 0 : tr.length > 0,
      iva,
    });
  }

  // Totales de impuestos del comprobante (el nodo Impuestos que trae TotalImpuestos…, no el de cada concepto).
  const totals = tags(clean, "Impuestos").map(attrs).find((t) => "TotalImpuestosTrasladados" in t || "TotalImpuestosRetenidos" in t) ?? {};
  const ivaFromConcepts = r2(concepts.reduce((s, x) => s + x.iva, 0));
  const ivaTransferred = "TotalImpuestosTrasladados" in totals ? num(totals.TotalImpuestosTrasladados) : ivaFromConcepts;
  const rates = new Set(
    tags(clean, "Traslado").map(attrs).filter((t) => t.Impuesto === "002" && t.TasaOCuota).map((t) => Number(t.TasaOCuota)),
  );
  const series = c.Serie?.trim() || null;
  const folio = c.Folio?.trim() || null;
  return {
    uuid,
    version: c.Version ?? c.version ?? "",
    type: c.TipoDeComprobante ?? "",
    series,
    folio,
    number: [series, folio].filter(Boolean).join("-") || uuid.slice(0, 8),
    date: (c.Fecha ?? "").slice(0, 10),
    currency: (c.Moneda ?? "MXN").toUpperCase(),
    exchangeRate: c.Moneda && c.Moneda !== "MXN" ? num(c.TipoCambio) || 0 : 1,
    paymentMethod: c.MetodoPago ?? null,
    issuer: { rfc: (em.Rfc ?? "").toUpperCase(), name: (em.Nombre ?? "").trim() },
    receiver: { rfc: (re.Rfc ?? "").toUpperCase(), name: (re.Nombre ?? "").trim() },
    subtotal: num(c.SubTotal),
    discount: num(c.Descuento),
    total: num(c.Total),
    ivaTransferred,
    ivaRate: rates.size === 1 ? [...rates][0] : null,
    withheld: num(totals.TotalImpuestosRetenidos),
    concepts,
  };
}

/** UUIDs (folio fiscal) que aparecen en un texto, en mayúsculas. */
export function uuidsIn(text: string): string[] {
  return Array.from(new Set((text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? []).map((u) => u.toUpperCase())));
}
