import { describe, expect, it } from "vitest";
import {
  EMPTY_LAYOUT,
  addCustomColumn,
  columnsForStage,
  moveColumn,
  parseCustomValue,
  parseLayout,
  removeCustomColumn,
  reorderStages,
  resolveColumns,
  resolveStages,
  updateColumn,
  updateStage,
} from "./layout";

describe("grupos", () => {
  it("sin personalizar respeta la propuesta", () => {
    // El grupo «5 Deal» ya no se muestra: el lead convertido se queda en «Calificado».
    expect(resolveStages("lead", EMPTY_LAYOUT).map((s) => s.code)).toEqual([
      "por_contactar",
      "contactado_sin_respuesta",
      "contactado_con_respuesta",
      "calificado",
      "no_calificado",
    ]);
  });
  it("reordena, renombra y cambia color sin perder etapas", () => {
    let l = reorderStages("deal", EMPTY_LAYOUT, ["ganada", "cotizacion_solicitada"]);
    l = updateStage("deal", l, "ganada", { label: "Cerradas", color: "#123456" });
    const s = resolveStages("deal", l);
    expect(s.map((x) => x.code).slice(0, 2)).toEqual(["ganada", "cotizacion_solicitada"]);
    expect(s).toHaveLength(6);
    expect(s[0]).toMatchObject({ label: "Cerradas", color: "#123456" });
  });
  it("volver al nombre original limpia el cambio", () => {
    const l = updateStage("lead", updateStage("lead", EMPTY_LAYOUT, "calificado", { label: "X" }), "calificado", { label: "Calificado" });
    expect(l.stages.find((s) => s.code === "calificado")).toEqual({ code: "calificado" });
  });
  it("ignora etapas desconocidas guardadas", () => {
    expect(resolveStages("lead", parseLayout({ stages: [{ code: "inventada" }] }))).toHaveLength(5);
  });
});

describe("columnas", () => {
  it("mueve una columna antes de otra", () => {
    const l = moveColumn("lead", EMPTY_LAYOUT, "owner_id", "origin");
    expect(resolveColumns("lead", l)[0].key).toBe("owner_id");
  });
  it("columnas ocultas de entrada (ADR-085) y que se pueden mostrar", () => {
    const visible = (l: typeof EMPTY_LAYOUT) => columnsForStage(resolveColumns("lead", l), "por_contactar").map((c) => c.key);
    expect(visible(EMPTY_LAYOUT)).toEqual(["origin", "location", "next_follow_up", "comments", "owner_id"]);
    expect(visible(updateColumn("lead", EMPTY_LAYOUT, "email", { hidden: false }))).toContain("email");
  });
  it("oculta, renombra y muestra en todos los grupos", () => {
    let l = updateColumn("lead", EMPTY_LAYOUT, "origin", { hidden: true });
    expect(columnsForStage(resolveColumns("lead", l), "por_contactar").some((c) => c.key === "origin")).toBe(false);
    l = updateColumn("lead", l, "origin", { hidden: false, label: "Fuente" });
    l = updateColumn("lead", l, "disqualify_reason", { stages: null });
    const cols = columnsForStage(resolveColumns("lead", l), "por_contactar");
    expect(cols.find((c) => c.key === "origin")?.label).toBe("Fuente");
    expect(cols.some((c) => c.key === "disqualify_reason")).toBe(true);
  });
  it("columna propia solo en un grupo y luego se quita", () => {
    const { layout, key } = addCustomColumn("deal", EMPTY_LAYOUT, "Metros m²", "number", ["en_negociacion"]);
    expect(key).toBe("c_metros_m");
    const cols = resolveColumns("deal", layout);
    expect(columnsForStage(cols, "en_negociacion").some((c) => c.key === key)).toBe(true);
    expect(columnsForStage(cols, "ganada").some((c) => c.key === key)).toBe(false);
    expect(resolveColumns("deal", removeCustomColumn(layout, key)).some((c) => c.key === key)).toBe(false);
  });
  it("no repite claves de columnas propias", () => {
    const a = addCustomColumn("lead", EMPTY_LAYOUT, "Obra", "text", null);
    const b = addCustomColumn("lead", a.layout, "Obra", "text", null);
    expect(b.key).toBe("c_obra_2");
  });
  it("layout inválido vuelve al de fábrica", () => {
    expect(parseLayout({ columns: [{ key: "DROP TABLE" }] })).toEqual(EMPTY_LAYOUT);
  });
});

describe("columnas de lista, enlace, archivo y calificación", () => {
  it("lista: solo opciones definidas; varias si se permite", () => {
    expect(parseCustomValue("dropdown", "Mármol", { options: ["Mármol", "Cuarzo"] })).toEqual({ ok: true, value: "Mármol" });
    expect(parseCustomValue("dropdown", ["Mármol", "Cuarzo"], { options: ["Mármol", "Cuarzo"], multiple: true })).toEqual({ ok: true, value: ["Mármol", "Cuarzo"] });
    expect(parseCustomValue("dropdown", "Otro", { options: ["Mármol"] }).ok).toBe(false);
  });
  it("enlace agrega https y valida", () => {
    expect(parseCustomValue("link", "drive.google.com/x")).toEqual({ ok: true, value: "https://drive.google.com/x" });
    expect(parseCustomValue("link", "no es enlace con espacios").ok).toBe(false);
  });
  it("archivos solo dentro de su registro", () => {
    expect(parseCustomValue("file", [{ path: "lead/00000000-0000-0000-0000-000000000001/a.pdf", name: "a.pdf", size: 1 }]).ok).toBe(true);
    expect(parseCustomValue("file", [{ path: "../otro/a.pdf", name: "a.pdf", size: 1 }]).ok).toBe(false);
  });
  it("calificación 0 a 5", () => {
    expect(parseCustomValue("rating", 4)).toEqual({ ok: true, value: 4 });
    expect(parseCustomValue("rating", 9).ok).toBe(false);
  });
});

describe("valores de columnas propias", () => {
  it("convierte según el tipo", () => {
    expect(parseCustomValue("money", "$1,200")).toEqual({ ok: true, value: 1200 });
    expect(parseCustomValue("number", "abc").ok).toBe(false);
    expect(parseCustomValue("bool", "true")).toEqual({ ok: true, value: true });
    expect(parseCustomValue("date", "")).toEqual({ ok: true, value: null });
  });
});

describe("papelera de columnas", () => {
  it("eliminar manda a la papelera y restaurar regresa la columna con su definición", async () => {
    const { deleteColumn, restoreColumn, purgeColumn, restorableTrash, resolveColumns, addCustomColumn, EMPTY_LAYOUT } = await import("./layout");
    const { layout: withCustom, key } = addCustomColumn("deal", EMPTY_LAYOUT, "Metros", "number", null);
    const now = new Date("2026-12-02T12:00:00Z");
    let l = deleteColumn("deal", withCustom, key, undefined, now);
    l = deleteColumn("deal", l, "location", undefined, now);
    const keys = resolveColumns("deal", l).map((c) => c.key);
    expect(keys).not.toContain(key);
    expect(keys).not.toContain("location");
    expect(restorableTrash(l, now.getTime()).map((t) => t.key)).toEqual(["location", key]);
    l = restoreColumn(l, key, now.getTime());
    expect(resolveColumns("deal", l).map((c) => c.key)).toContain(key);
    const purged = purgeColumn(l, "location");
    expect(restoreColumn(purged, "location", now.getTime())).toBe(purged);
    const late = now.getTime() + 31 * 86_400_000;
    expect(restorableTrash(l, late)).toEqual([]);
  });
});
