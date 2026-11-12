import { describe, expect, it } from "vitest";
import { EMPTY_FILTERS, EMPTY_VALUE, activeFilterCount, applyFilters, matchesRule, parseFilters } from "./filters";

const rows = [
  { id: "1", name: "Casa Lomas", stage: "por_contactar", owner_id: "a", origin: "maya_ads", custom_fields: { c_mat: ["Mármol", "Cuarzo"] }, value_mxn: 1000, next_follow_up: "2026-11-10" },
  { id: "2", name: "Torre Alta", stage: "calificado", owner_id: "b", origin: "expo", custom_fields: {}, value_mxn: 5000, next_follow_up: null },
  { id: "3", name: "Club Golf", stage: "calificado", owner_id: null, origin: "maya_ads", custom_fields: { c_mat: ["Granito"] }, value_mxn: null, next_follow_up: "2026-11-20" },
];
const fields = [
  { key: "stage", label: "Grupo", type: "option" as const },
  { key: "origin", label: "Origen", type: "option" as const },
  { key: "value_mxn", label: "Valor", type: "money" as const },
  { key: "next_follow_up", label: "Seguimiento", type: "date" as const },
  { key: "c_mat", label: "Material", type: "dropdown" as const },
];
const run = (f = EMPTY_FILTERS, query = "") => applyFilters(rows, f, { query, fields, hasAlert: (id) => id === "2", searchKeys: ["name"] }).map((r) => r.id);

describe("filtros del tablero", () => {
  it("sin filtros muestra todo", () => expect(run()).toEqual(["1", "2", "3"]));
  it("rápidos: dentro de una columna es «o», entre columnas es «y»", () => {
    expect(run({ ...EMPTY_FILTERS, quick: { stage: ["calificado"], origin: ["maya_ads", "expo"] } })).toEqual(["2", "3"]);
    expect(run({ ...EMPTY_FILTERS, quick: { stage: ["calificado"], origin: ["maya_ads"] } })).toEqual(["3"]);
  });
  it("rápidos: «sin dato» y listas múltiples", () => {
    expect(run({ ...EMPTY_FILTERS, quick: { owner_id: [EMPTY_VALUE] } })).toEqual(["3"]);
    expect(run({ ...EMPTY_FILTERS, quick: { c_mat: ["Cuarzo"] } })).toEqual(["1"]);
  });
  it("avanzados por tipo", () => {
    expect(matchesRule(rows[1], { id: "x", field: "value_mxn", op: "gt", value: "2000" }, "money")).toBe(true);
    expect(matchesRule(rows[2], { id: "x", field: "value_mxn", op: "gt", value: "2000" }, "money")).toBe(false);
    expect(matchesRule(rows[0], { id: "x", field: "next_follow_up", op: "before", value: "2026-11-15" }, "date")).toBe(true);
    expect(matchesRule(rows[1], { id: "x", field: "next_follow_up", op: "empty", value: "" }, "date")).toBe(true);
    expect(matchesRule(rows[0], { id: "x", field: "name", op: "contains", value: "lomas" }, "text")).toBe(true);
  });
  it("búsqueda sin acentos y solo con alertas", () => {
    expect(run(EMPTY_FILTERS, "torre")).toEqual(["2"]);
    expect(run({ ...EMPTY_FILTERS, onlyAlerts: true })).toEqual(["2"]);
  });
  it("cuenta filtros activos e ignora reglas a medio llenar", () => {
    expect(activeFilterCount({ quick: { a: ["x"], b: [] }, rules: [{ id: "1", field: "name", op: "contains", value: "" }], onlyAlerts: true })).toBe(2);
  });
  it("parseFilters descarta basura", () => {
    expect(parseFilters({ quick: { a: ["x", 3] }, rules: [{ field: "n", op: "hack" }], onlyAlerts: "si" })).toEqual({ quick: { a: ["x"] }, rules: [], onlyAlerts: false });
  });
});
