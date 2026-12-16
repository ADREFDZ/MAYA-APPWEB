/** Búsqueda global (ADR-083): tipos compartidos entre la acción del servidor y el buscador. */
export type SearchKind = "account" | "contact" | "deal" | "lead" | "quote" | "order" | "po" | "sipl" | "product" | "slab";
/** Filtros del buscador; coinciden con p_kind de app_search. */
export type SearchGroup = "clientes" | "deals" | "documentos" | "inventario";
export type SearchTone = "neutral" | "ok" | "warning" | "danger" | "info";

export type SearchHit = {
  key: string;
  kind: SearchKind;
  group: SearchGroup;
  title: string;
  sub: string;
  status: string | null;
  tone: SearchTone;
  /** Color de la etapa (leads y deals), como en los tableros del CRM. */
  dot: string | null;
  href: string;
  image: string | null;
};

/** Quita acentos y pasa a minúsculas (igual que private.search_fold) para resaltar coincidencias. */
export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Partes de un texto marcando dónde aparece cada palabra buscada (sin importar acentos ni mayúsculas).
 * NFD puede cambiar la longitud, así que se compara carácter por carácter sobre la versión sin acentos.
 */
export function highlight(text: string, query: string): { t: string; hit: boolean }[] {
  const words = fold(query).split(/\s+/).filter((w) => w.length > 0);
  if (!text || words.length === 0) return [{ t: text, hit: false }];
  const folded = Array.from(text).map((c) => fold(c));
  const base = folded.join("");
  // Mapa de posición en `base` → índice del carácter original.
  const owner: number[] = [];
  folded.forEach((f, i) => { for (let k = 0; k < f.length; k++) owner.push(i); });
  const mark = new Array<boolean>(folded.length).fill(false);
  for (const w of words) {
    let from = 0;
    for (;;) {
      const at = base.indexOf(w, from);
      if (at < 0) break;
      for (let k = at; k < at + w.length; k++) mark[owner[k]] = true;
      from = at + w.length;
    }
  }
  const chars = Array.from(text);
  const out: { t: string; hit: boolean }[] = [];
  chars.forEach((c, i) => {
    const last = out[out.length - 1];
    if (last && last.hit === mark[i]) last.t += c;
    else out.push({ t: c, hit: mark[i] });
  });
  return out;
}
