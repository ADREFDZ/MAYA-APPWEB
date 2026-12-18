/**
 * Proveedor del SKU sugerido desde el proveedor de una OC (ADR-128). El catálogo de códigos del SKU
 * («Bases» del Generador_SKU) y los proveedores del ERP son listas distintas y no están ligadas, así
 * que se compara el nombre sin acentos, signos ni sufijos de sociedad. Solo se sugiere con una
 * coincidencia única; si no, se deja vacío para que Compras lo elija.
 */
const SUFFIXES = /\b(s\.?\s?a\.?(\s?de\s?c\.?\s?v\.?)?|s\.?\s?de\s?r\.?\s?l\.?(\s?de\s?c\.?\s?v\.?)?|s\.?\s?r\.?\s?l\.?|s\.?\s?p\.?\s?a\.?|co\.?|ltd\.?a?|ldt\.?|limited|inc\.?|corp\.?|llc|gmbh|pvt\.?|private|company|sanayi|ticaret|ltda\.?|a\.?\s?s\.?|ltd\s?sti)\b/g;

export function normalizeCompany(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(SUFFIXES, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function suggestSkuSupplier(codes: { kind: string; code: string; name: string }[], supplierName: string | null | undefined): string | null {
  const target = normalizeCompany(supplierName ?? "");
  if (target.length < 3) return null;
  const suppliers = codes.filter((c) => c.kind === "proveedor");
  const exact = suppliers.filter((c) => normalizeCompany(c.name) === target);
  if (exact.length === 1) return exact[0].code;
  if (exact.length > 1) return null;
  // Uno contiene al otro como palabras completas («Petromar» ↔ «Petromar Granitos»).
  const words = (s: string) => ` ${s} `;
  const partial = suppliers.filter((c) => {
    const n = normalizeCompany(c.name);
    return n.length >= 3 && (words(target).includes(words(n)) || words(n).includes(words(target)));
  });
  return partial.length === 1 ? partial[0].code : null;
}
