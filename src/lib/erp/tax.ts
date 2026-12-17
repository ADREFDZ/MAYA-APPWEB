/**
 * Datos fiscales del catálogo (ADR-117): clave SAT del producto (c_ClaveProdServ), clave de unidad (c_ClaveUnidad)
 * y la fracción arancelaria que se propone según el material.
 */

/** Renglón de Configuración → Datos fiscales del catálogo. */
export type MaterialTax = { material: string; sat_product_key: string | null; sat_description: string | null; tariff_code: string | null; confirmed: boolean };

export const SAT_PRODUCT_KEY = /^[0-9]{8}$/;
export const SAT_UNIT_KEY = /^[A-Z0-9]{2,3}$/;

const norm = (s: string | null | undefined) => (s ?? "").trim().toLocaleLowerCase("es");

/** Lo que se propone para un material (sin distinguir mayúsculas). */
export function taxForMaterial(defaults: MaterialTax[], material: string | null | undefined): MaterialTax | null {
  const m = norm(material);
  return m ? (defaults.find((d) => norm(d.material) === m) ?? null) : null;
}

/** «11111605 · Mármol» si se conoce la descripción. */
export function satLabel(key: string | null | undefined, defaults: MaterialTax[]): string {
  if (!key) return "—";
  const d = defaults.find((x) => x.sat_product_key === key && x.sat_description);
  return d ? `${key} · ${d.sat_description}` : key;
}

/** Claves SAT conocidas (para sugerir al capturar), sin repetir. */
export function knownSatKeys(defaults: MaterialTax[]): { key: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const d of defaults) if (d.sat_product_key && !seen.has(d.sat_product_key)) seen.set(d.sat_product_key, d.sat_description ?? "");
  return [...seen].map(([key, desc]) => ({ key, label: desc ? `${key} · ${desc}` : key }));
}
