import { isBlank, mapValue, toBool, toCurrency, toDate, toDimensions, toNumber, toPoStatus, toText, toThicknessMm } from "./parse";
import type { ImportField, ImportTemplate, Row, Severity } from "./templates";

export type ImportIssue = { row: number; field?: string; code: string; label: string; severity: Severity; quality?: string };

export type ValidationResult = {
  template: string;
  total: number;
  /** Filas sin errores (pueden tener avisos). */
  valid: number;
  rows: Row[];
  issues: ImportIssue[];
  /** Conteo por revisión (code → filas). */
  byCheck: Record<string, number>;
  /** Conteo por indicador de calidad (erp_quality_checks.code → filas con problema). */
  byQuality: Record<string, number>;
  /** Columnas que la plantilla espera y el archivo no trae. */
  missingColumns: string[];
};

function convert(field: ImportField, raw: unknown): { value: unknown; problem?: string } {
  if (isBlank(raw)) return { value: null };
  switch (field.type) {
    case "number":
    case "money": {
      const n = toNumber(raw);
      return n === null ? { value: null, problem: "no es un número" } : { value: n };
    }
    case "date": {
      const d = toDate(raw);
      return d === null ? { value: null, problem: "fecha no reconocida" } : { value: d };
    }
    case "bool":
      return { value: toBool(raw) };
    case "currency": {
      const c = toCurrency(raw);
      return c === null ? { value: null, problem: "moneda no reconocida" } : { value: c };
    }
    case "enum": {
      const v = mapValue(raw, field.dict ?? {});
      if (v !== null) return { value: v };
      return field.keepUnknown ? { value: toText(raw), problem: "valor fuera de la lista (se conserva)" } : { value: null, problem: "valor fuera de la lista" };
    }
    case "dimensions":
      return { value: toDimensions(raw) };
    case "thickness":
      return { value: toThicknessMm(raw) };
    case "po_status":
      return { value: toPoStatus(raw) };
    default:
      return { value: toText(raw) };
  }
}

/**
 * Convierte y revisa las filas de un Excel de SPS con su plantilla. No escribe nada en la base de datos.
 * `rows` son objetos {encabezado: valor} tal como salen del archivo.
 */
export function validateRows(template: ImportTemplate, rows: Row[], headers?: string[]): ValidationResult {
  const present = new Set(headers ?? Object.keys(rows[0] ?? {}));
  const missingColumns = template.fields.filter((f) => !present.has(f.source)).map((f) => f.source);
  const issues: ImportIssue[] = [];
  const out: Row[] = [];
  const sourceRows = rows.filter((r) => !template.skipRow?.(r));

  sourceRows.forEach((raw, index) => {
    const row: Row = {};
    for (const field of template.fields) {
      const { value, problem } = convert(field, raw[field.source]);
      row[field.target] = value;
      if (problem) issues.push({ row: index, field: field.target, code: "formato", label: `${field.label}: ${problem}`, severity: field.keepUnknown ? "aviso" : "error" });
      if (field.required && (value === null || value === undefined || value === "")) {
        issues.push({ row: index, field: field.target, code: "obligatorio", label: `Falta ${field.label}`, severity: "error" });
      }
    }
    for (const check of template.checks) {
      if (check.test(row)) issues.push({ row: index, code: check.code, label: check.label, severity: check.severity, quality: check.quality });
    }
    out.push(row);
  });

  // Claves repetidas
  const seen = new Map<string, number>();
  out.forEach((row, index) => {
    const parts = template.key.map((k) => row[k]);
    if (parts.some((p) => p === null || p === undefined || p === "")) return;
    const k = parts.map(String).join("|").toLowerCase();
    if (seen.has(k)) issues.push({ row: index, code: "clave_repetida", label: `${template.key.join(" + ")} repetido`, severity: "error" });
    else seen.set(k, index);
  });

  for (const x of template.crossChecks?.(out) ?? []) issues.push({ row: x.index, code: x.code, label: x.label, severity: x.severity, quality: x.quality });

  const byCheck: Record<string, number> = {};
  const byQuality: Record<string, number> = {};
  const rowsWith = (pred: (i: ImportIssue) => boolean) => {
    const set = new Map<string, Set<number>>();
    for (const i of issues) if (pred(i)) (set.get(i.code) ?? set.set(i.code, new Set()).get(i.code)!).add(i.row);
    return set;
  };
  for (const [code, set] of rowsWith(() => true)) byCheck[code] = set.size;
  const q = new Map<string, Set<number>>();
  for (const i of issues) if (i.quality) (q.get(i.quality) ?? q.set(i.quality, new Set()).get(i.quality)!).add(i.row);
  for (const [code, set] of q) byQuality[code] = set.size;

  const errorRows = new Set(issues.filter((i) => i.severity === "error").map((i) => i.row));
  return { template: template.code, total: out.length, valid: out.length - errorRows.size, rows: out, issues, byCheck, byQuality, missingColumns };
}
