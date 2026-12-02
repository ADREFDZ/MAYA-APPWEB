/**
 * Búsqueda sin importar acentos ni mayúsculas (ADR-058).
 * Los vendedores casi nunca escriben acentos: «publico» debe encontrar «Público» y al revés.
 * Se arma una expresión regular para el filtro `imatch` de Supabase (no requiere cambios en la base).
 */
const GROUPS: Record<string, string> = {
  a: "aáàäâ",
  e: "eéèëê",
  i: "iíìïî",
  o: "oóòöô",
  u: "uúùüû",
  n: "nñ",
  c: "cç",
};
const TO_BASE: Record<string, string> = {};
for (const [base, chars] of Object.entries(GROUPS)) for (const ch of chars) TO_BASE[ch] = base;

/** Texto limpio: sin caracteres que rompen el filtro de Supabase, espacios juntos y máximo 60 caracteres. */
export function cleanSearchTerm(q: string): string {
  return q.replace(/[%_,()"\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

/** Expresión regular que acepta cada vocal (y ñ, ç) con o sin acento. «Público» → «p[uúùüû]bl[iíìïî]c[oóòöô]». */
export function accentInsensitivePattern(term: string): string {
  let out = "";
  for (const ch of cleanSearchTerm(term).toLowerCase()) {
    const base = TO_BASE[ch];
    if (base) out += `[${GROUPS[base]}]`;
    else if (/[.*+?^${}|[\]]/.test(ch)) out += `\\${ch}`;
    else out += ch;
  }
  return out;
}

/** Condición `or` de Supabase: alguno de los campos contiene el término, sin importar acentos. */
export function accentOr(fields: string[], term: string): string {
  const pattern = accentInsensitivePattern(term);
  return fields.map((f) => `${f}.imatch."${pattern}"`).join(",");
}
