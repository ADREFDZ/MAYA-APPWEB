import { describe, expect, it } from "vitest";
import { aiSettingsSchema, exampleSchema, formatTranscript, knowledgeProblems, knowledgeSchema, parseTranscript, toList } from "./bot-ai";

const base = {
  enabled: false,
  assistant_name: "Asistente",
  persona: "p",
  goal: "g",
  handoff_rules: "h",
  forbidden: "f",
  closing_instruction: "c",
  max_turns: "20",
  required_fields: [{ key: "nombre", label: "Nombre", required: true }],
  // Seguridad y límites (ADR-047).
  test_only: true,
  daily_budget_usd: "5",
  max_msgs_per_minute: "6",
  max_msgs_per_day: "40",
  max_catalogs: "2",
  max_strikes: "3",
  allowed_domains: "",
  allowed_phones: "",
};

describe("asistente IA: validación", () => {
  it("acepta configuración válida y convierte números", () => {
    const r = aiSettingsSchema.safeParse(base);
    expect(r.success).toBe(true);
    expect(r.data?.max_turns).toBe(20);
  });

  it("rechaza claves repetidas o sin obligatorios", () => {
    expect(aiSettingsSchema.safeParse({ ...base, required_fields: [base.required_fields[0], base.required_fields[0]] }).success).toBe(false);
    expect(aiSettingsSchema.safeParse({ ...base, required_fields: [{ key: "correo", label: "Correo", required: false }] }).success).toBe(false);
    expect(aiSettingsSchema.safeParse({ ...base, required_fields: [{ key: "Mal Clave", label: "x", required: true }] }).success).toBe(false);
  });

  it("limpia listas de preguntas y palabras clave", () => {
    expect(toList("precio, Precio; costo\n  cuánto cuesta ")).toEqual(["precio", "costo", "cuánto cuesta"]);
  });

  it("valida conocimiento y bloquea activar PENDIENTE", () => {
    const r = knowledgeSchema.safeParse({ category: "showroom", title: "Dirección", content: "PENDIENTE", questions: "dónde están", keywords: "", is_active: true });
    expect(r.success).toBe(true);
    expect(knowledgeProblems(r.data!)).toMatch(/PENDIENTE/);
    expect(knowledgeSchema.safeParse({ category: "nada", title: "x", content: "y", is_active: true }).success).toBe(false);
  });

  it("convierte conversaciones de prueba de texto a mensajes y de regreso", () => {
    const msgs = parseTranscript("Cliente: Hola\nquiero mármol\nAsistente: Con gusto\nC: Soy Ana");
    expect(msgs).toEqual([
      { role: "cliente", text: "Hola\nquiero mármol" },
      { role: "asistente", text: "Con gusto" },
      { role: "cliente", text: "Soy Ana" },
    ]);
    expect(formatTranscript(msgs)).toContain("Asistente: Con gusto");
  });

  it("exige un mensaje del cliente en cada prueba", () => {
    expect(exampleSchema.safeParse({ title: "x", messages: [{ role: "asistente", text: "hola" }], expectations: {}, is_active: true }).success).toBe(false);
  });
});
