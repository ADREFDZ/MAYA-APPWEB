import { describe, expect, it } from "vitest";
import { describeRule, ruleFields, ruleSchema, writableFields, type Rule } from "./automations";
import { EMPTY_LAYOUT, addCustomColumn } from "./layout";

const base: Rule = {
  kind: "deal",
  name: "Prueba",
  is_active: true,
  trigger_type: "tiempo_en_etapa",
  trigger_config: { stage: "en_negociacion", days: 14, sin_respuesta: true, sin_respuesta_dias: 14 },
  conditions: [],
  actions: [{ type: "mover_etapa", to_stage: "cotizacion_enviada" }],
};

describe("reglas tipo Monday", () => {
  it("acepta una regla de la propuesta", () => {
    expect(ruleSchema.safeParse(base).success).toBe(true);
  });

  it("frase con condiciones y varias acciones", () => {
    const r: Rule = {
      ...base,
      trigger_type: "cambio_etapa",
      trigger_config: { to_stage: "cotizacion_enviada" },
      conditions: [{ field: "value_mxn", op: "mayor", value: "500000" }],
      actions: [
        { type: "avisar", to: "gerencia" },
        { type: "programar_seguimiento", days: 3 },
      ],
    };
    expect(ruleSchema.safeParse(r).success).toBe(true);
    const d = describeRule(r, { field: (k) => (k === "value_mxn" ? "Valor sin IVA" : k), value: (_f, v) => v, person: () => "" });
    expect(d.when).toBe("Cuando un deal pasa a «Cot. Enviada»");
    expect(d.conditions[0]).toBe("«Valor sin IVA» es mayor que «500000»");
    expect(d.actions).toEqual(["avisar a gerencia de ventas", "programar seguimiento en 3 días"]);
  });

  it("no permite mover a Deal, ni mover de etapa al cambiar de etapa, ni convertir deals", () => {
    expect(ruleSchema.safeParse({ ...base, kind: "lead", trigger_config: { stage: "calificado", days: 3 }, actions: [{ type: "mover_etapa", to_stage: "deal" }] }).success).toBe(false);
    expect(ruleSchema.safeParse({ ...base, trigger_type: "cambio_etapa", trigger_config: { to_stage: "ganada" } }).success).toBe(false);
    expect(ruleSchema.safeParse({ ...base, actions: [{ type: "convertir_deal" }] }).success).toBe(false);
  });

  it("pide los datos de cada disparador", () => {
    expect(ruleSchema.safeParse({ ...base, trigger_config: {} }).success).toBe(false);
    expect(ruleSchema.safeParse({ ...base, trigger_type: "fecha_llega", trigger_config: {} }).success).toBe(false);
    expect(ruleSchema.safeParse({ ...base, actions: [] }).success).toBe(false);
    expect(ruleSchema.safeParse({ ...base, actions: [{ type: "avisar", to: "usuario" }] }).success).toBe(false);
  });

  it("fechas y periodos legibles", () => {
    const f = describeRule({ ...base, trigger_type: "fecha_llega", trigger_config: { column: "expected_close", offset_days: -3 } });
    expect(f.when).toContain("faltan 3 días");
    const p = describeRule({ ...base, trigger_type: "periodico", trigger_config: { frequency: "semanal", weekday: 1 } });
    expect(p.when).toBe("Cada lunes");
  });

  it("incluye columnas propias en condiciones y en «cambiar columna»", () => {
    const { layout } = addCustomColumn("lead", EMPTY_LAYOUT, "Material", "dropdown", null, { options: ["Mármol", "Cuarzo"] });
    expect(ruleFields("lead", layout).some((f) => f.key === "c_material" && f.options?.length === 2)).toBe(true);
    expect(writableFields("lead", layout).some((f) => f.key === "c_material")).toBe(true);
    expect(writableFields("lead").some((f) => f.key === "stage")).toBe(false);
  });
});
