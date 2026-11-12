import type { FieldDef, FieldType } from "./config";

/**
 * Filtros del tablero (estilo Monday). Son de cada persona: viven en su navegador o en sus vistas guardadas,
 * nunca cambian lo que ven los demás.
 *
 * - Rápidos: por columna se eligen valores (dentro de la misma columna = «o»; entre columnas = «y»).
 * - Avanzados: reglas «columna · condición · valor», todas deben cumplirse.
 */
export type Operator = "is" | "is_not" | "contains" | "not_contains" | "empty" | "not_empty" | "gt" | "lt" | "before" | "after";
export type AdvancedRule = { id: string; field: string; op: Operator; value: string };
export type BoardFilters = { quick: Record<string, string[]>; rules: AdvancedRule[]; onlyAlerts: boolean };

export const EMPTY_FILTERS: BoardFilters = { quick: {}, rules: [], onlyAlerts: false };
/** Valor especial para «sin dato». */
export const EMPTY_VALUE = "__vacio__";

export const OPERATOR_LABEL: Record<Operator, string> = {
  is: "es",
  is_not: "no es",
  contains: "contiene",
  not_contains: "no contiene",
  empty: "está vacío",
  not_empty: "no está vacío",
  gt: "mayor que",
  lt: "menor que",
  before: "antes de",
  after: "después de",
};

/** Condiciones que tienen sentido para cada tipo de columna. */
export function operatorsFor(type: FieldType): Operator[] {
  switch (type) {
    case "money":
    case "number":
    case "rating":
      return ["is", "gt", "lt", "empty", "not_empty"];
    case "date":
      return ["is", "before", "after", "empty", "not_empty"];
    case "option":
    case "owner":
    case "dropdown":
    case "bool":
      return ["is", "is_not", "empty", "not_empty"];
    case "file":
      return ["empty", "not_empty"];
    default:
      return ["contains", "not_contains", "is", "is_not", "empty", "not_empty"];
  }
}

export const needsValue = (op: Operator) => op !== "empty" && op !== "not_empty";

type AnyRow = Record<string, unknown> & { id: string };

export function rawValue(row: AnyRow, key: string): unknown {
  return key.startsWith("c_") ? (row.custom_fields as Record<string, unknown> | undefined)?.[key] : row[key];
}

const isEmpty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
const norm = (v: unknown) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

/** Valores de un registro para filtros rápidos (las listas múltiples dan varios). */
export function quickValues(row: AnyRow, key: string): string[] {
  const v = rawValue(row, key);
  if (isEmpty(v)) return [EMPTY_VALUE];
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === "boolean") return [v ? "true" : "false"];
  return [String(v)];
}

export function matchesRule(row: AnyRow, rule: AdvancedRule, type: FieldType): boolean {
  const v = rawValue(row, rule.field);
  switch (rule.op) {
    case "empty":
      return isEmpty(v);
    case "not_empty":
      return !isEmpty(v);
  }
  if (rule.value === "") return true; // regla a medio llenar: no filtra
  if (type === "money" || type === "number" || type === "rating") {
    if (isEmpty(v)) return false;
    const n = Number(v);
    const target = Number(rule.value);
    if (Number.isNaN(target)) return true;
    return rule.op === "gt" ? n > target : rule.op === "lt" ? n < target : n === target;
  }
  if (type === "date") {
    if (isEmpty(v)) return false;
    const d = String(v).slice(0, 10);
    return rule.op === "before" ? d < rule.value : rule.op === "after" ? d > rule.value : d === rule.value;
  }
  const values = Array.isArray(v) ? v.map(norm) : [norm(typeof v === "boolean" ? (v ? "true" : "false") : v)];
  const target = norm(rule.value);
  switch (rule.op) {
    case "is":
      return values.includes(target);
    case "is_not":
      return !values.includes(target);
    case "contains":
      return values.some((x) => x.includes(target));
    case "not_contains":
      return !values.some((x) => x.includes(target));
    default:
      return true;
  }
}

/** Aplica búsqueda, filtros rápidos, avanzados y «solo con alertas». */
export function applyFilters<R extends AnyRow>(
  rows: R[],
  filters: BoardFilters,
  opts: { query: string; fields: FieldDef[]; hasAlert: (id: string) => boolean; searchKeys: string[] },
): R[] {
  const q = norm(opts.query);
  const typeOf = new Map(opts.fields.map((f) => [f.key, f.type]));
  const quick = Object.entries(filters.quick).filter(([, vals]) => vals.length > 0);
  const rules = filters.rules.filter((r) => r.field && (!needsValue(r.op) || r.value !== ""));
  return rows.filter((row) => {
    if (filters.onlyAlerts && !opts.hasAlert(row.id)) return false;
    for (const [key, vals] of quick) {
      const mine = quickValues(row, key);
      if (!mine.some((m) => vals.includes(m))) return false;
    }
    for (const rule of rules) if (!matchesRule(row, rule, typeOf.get(rule.field) ?? "text")) return false;
    if (q && !opts.searchKeys.some((k) => norm(rawValue(row, k)).includes(q))) return false;
    return true;
  });
}

export function activeFilterCount(f: BoardFilters): number {
  return Object.values(f.quick).filter((v) => v.length).length + f.rules.filter((r) => r.field && (!needsValue(r.op) || r.value !== "")).length + (f.onlyAlerts ? 1 : 0);
}

/** Lee filtros guardados sin confiar en su forma. */
export function parseFilters(raw: unknown): BoardFilters {
  if (!raw || typeof raw !== "object") return EMPTY_FILTERS;
  const o = raw as Record<string, unknown>;
  const quick: Record<string, string[]> = {};
  if (o.quick && typeof o.quick === "object") {
    for (const [k, v] of Object.entries(o.quick as Record<string, unknown>)) {
      if (Array.isArray(v)) quick[k.slice(0, 60)] = v.filter((x) => typeof x === "string").slice(0, 50) as string[];
    }
  }
  const ops = Object.keys(OPERATOR_LABEL);
  const rules: AdvancedRule[] = Array.isArray(o.rules)
    ? (o.rules as Record<string, unknown>[])
        .filter((r) => r && typeof r.field === "string" && typeof r.op === "string" && ops.includes(r.op as string))
        .slice(0, 20)
        .map((r, i) => ({ id: String(r.id ?? `r${i}`), field: String(r.field), op: r.op as Operator, value: String(r.value ?? "").slice(0, 200) }))
    : [];
  return { quick, rules, onlyAlerts: o.onlyAlerts === true };
}
