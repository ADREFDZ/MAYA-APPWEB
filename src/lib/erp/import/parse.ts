/**
 * Conversión de valores tal como vienen en las exportaciones de Stone Profit (SPS).
 * SPS exporta números con símbolos («Mx$773,085.50», «$40,370.00»), fechas como texto u objeto,
 * monedas como «MXN - Mexican» y estatus combinados («73% Fulfilled - Received»).
 */

export const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (typeof v === "number" && Number.isNaN(v));

export function toText(v: unknown): string | null {
  if (isBlank(v)) return null;
  return String(v).replace(/\s+/g, " ").trim();
}

/** «Mx$773,085.50», «$40,370.00», «-0.01», «(1,200.00)», 1500 → número. */
export function toNumber(v: unknown): number | null {
  if (isBlank(v)) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v).trim();
  const negative = /^\(.*\)$/.test(s) || s.startsWith("-");
  s = s.replace(/[()]/g, "").replace(/^-/, "").replace(/[A-Za-z$€\s]/g, "").replace(/,/g, "");
  if (s === "" || s === ".") return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Fecha a «AAAA-MM-DD». Acepta Date, ISO, «MM/DD/AAAA» y «Dec 3, 2026» (formatos de SPS) y número de serie de Excel. */
export function toDate(v: unknown): string | null {
  if (isBlank(v)) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "number") {
    // Serie de Excel (días desde 1899-12-30)
    if (v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
    return null;
  }
  const s = String(v).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  // Como las listas de SPS: «Dec 3, 2026».
  const named = s.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/);
  if (named) {
    const m = MONTHS.indexOf(named[1].toLowerCase());
    if (m >= 0) return `${named[3]}-${String(m + 1).padStart(2, "0")}-${named[2].padStart(2, "0")}`;
  }
  return null;
}

export function toBool(v: unknown): boolean | null {
  if (isBlank(v)) return null;
  const s = String(v).trim().toLowerCase();
  if (["yes", "y", "si", "sí", "true", "1"].includes(s)) return true;
  if (["no", "n", "false", "0"].includes(s)) return false;
  return null;
}

/** «MXN - Mexican» → MXN; «USD - USD» → USD; «Mx$…» → MXN. */
export function toCurrency(v: unknown): string | null {
  const s = toText(v);
  if (!s) return null;
  const code = s.slice(0, 3).toUpperCase();
  if (["MXN", "USD", "EUR"].includes(code)) return code;
  if (s.startsWith("Mx$")) return "MXN";
  if (s.startsWith("€")) return "EUR";
  // La lista de proveedores de SPS dice «Mexican», «USD» o «Euro».
  const word = norm(s);
  if (word === "mexican" || word === "peso" || word === "pesos") return "MXN";
  if (word === "euro" || word === "euros") return "EUR";
  return null;
}

/** Busca un valor en un diccionario sin importar mayúsculas, acentos ni espacios extra. */
export function mapValue(v: unknown, dict: Record<string, string>): string | null {
  const s = toText(v);
  if (!s) return null;
  const key = norm(s);
  for (const [k, val] of Object.entries(dict)) if (norm(k) === key) return val;
  return null;
}

export const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** «325 x 200» → { length: 325, width: 200 } (cm). */
export function toDimensions(v: unknown): { length: number; width: number } | null {
  const s = toText(v);
  if (!s) return null;
  const m = s.match(/(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)/);
  return m ? { length: Number(m[1]), width: Number(m[2]) } : null;
}

/** «73% Fulfilled - Received» → { pct: 73, stage: "received" }; «Pending - In Transit» → { pct: 0, stage: "in_transit" }. */
export function toPoStatus(v: unknown): { pct: number; stage: string | null } | null {
  const s = toText(v);
  if (!s) return null;
  const pct = s.match(/(\d+)%/);
  const [, after = ""] = s.split(" - ");
  const stage = after.trim() ? after.trim().toLowerCase().replace(/\s+/g, "_") : null;
  return { pct: pct ? Number(pct[1]) : /fulfilled/i.test(s) && !/pending/i.test(s) ? 100 : 0, stage };
}

/** Espesor «2CM», «18MM», «1 cm» → milímetros. */
export function toThicknessMm(v: unknown): number | null {
  const s = toText(v);
  if (!s) return null;
  const m = s.replace(",", ".").match(/(\d+(?:\.\d+)?)\s*(mm|cm)?/i);
  if (!m) return null;
  const n = Number(m[1]);
  return (m[2] ?? "cm").toLowerCase() === "cm" ? Math.round(n * 10) : Math.round(n);
}
