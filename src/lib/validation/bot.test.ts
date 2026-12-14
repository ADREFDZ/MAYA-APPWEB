import { describe, expect, it } from "vitest";
import { botMessageFromFormData, botOptionFromFormData, botSettingsFromFormData } from "./bot";

function fd(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

describe("botMessageFromFormData", () => {
  it("toma títulos de botones por id", () => {
    const r = botMessageFromFormData(fd({ key: "bienvenida", body: " Hola ", button_a: "Cotizar", button_b: "Proveedor", is_active: "on" }), ["a", "b"], false);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.body).toBe("Hola");
      expect(r.data.buttons).toEqual([{ id: "a", title: "Cotizar" }, { id: "b", title: "Proveedor" }]);
      expect(r.data.list_button).toBeNull();
    }
  });
  it("rechaza botón demasiado largo y mensaje vacío", () => {
    const r = botMessageFromFormData(fd({ key: "bienvenida", body: "", button_a: "Un texto muy largo para un botón" }), ["a"], false);
    expect(r.success).toBe(false);
  });
});

describe("botSettingsFromFormData", () => {
  it("arma el horario por día", () => {
    const r = botSettingsFromFormData(fd({ hours_enabled: "on", pause_days: "7", open_1: "on", from_1: "09:00", to_1: "18:00", from_2: "09:00", to_2: "18:00" }));
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.hours).toEqual({ "1": ["09:00", "18:00"] });
  });
  it("valida que el cierre sea después de la apertura", () => {
    const r = botSettingsFromFormData(fd({ pause_days: "7", open_1: "on", from_1: "18:00", to_1: "09:00" }));
    expect(r.success).toBe(false);
  });
  it("exige al menos un día si el horario está activo", () => {
    const r = botSettingsFromFormData(fd({ hours_enabled: "on", pause_days: "7" }));
    expect(r.success).toBe(false);
  });
});

describe("botOptionFromFormData", () => {
  const ID = "8f0d3c1e-1d2b-4a55-9b7e-3c2f1a0b9d8e";
  it("normaliza palabras clave", () => {
    const r = botOptionFromFormData(fd({ id: ID, title: "Showroom", description: "", action: "mensaje", reply: "Estamos en León", keywords: "Dirección, horario, dirección", is_active: "on" }));
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.keywords).toEqual(["dirección", "horario"]);
      expect(r.data.description).toBeNull();
      expect(r.data.routing_contact_id).toBeNull();
    }
  });
  it("exige responsable cuando la acción lo requiere", () => {
    const r = botOptionFromFormData(fd({ id: ID, title: "Compras", action: "registro", reply: "Hola", keywords: "" }));
    expect(r.success).toBe(false);
  });
  it("acepta hasta 3 preguntas con datos distintos", () => {
    const base = { id: ID, title: "Prov", action: "registro", reply: "Gracias", keywords: "", routing_contact_id: ID };
    const ok = botOptionFromFormData(fd({ ...base, questions: JSON.stringify([{ key: "empresa", text: " ¿Empresa? " }, { key: "ofrece", text: "¿Qué ofrece?" }]) }));
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.questions[0]).toEqual({ key: "empresa", text: "¿Empresa?" });
    const dup = botOptionFromFormData(fd({ ...base, questions: JSON.stringify([{ key: "empresa", text: "a" }, { key: "empresa", text: "b" }]) }));
    expect(dup.success).toBe(false);
    const bad = botOptionFromFormData(fd({ ...base, questions: JSON.stringify([{ key: "password", text: "a" }]) }));
    expect(bad.success).toBe(false);
    const broken = botOptionFromFormData(fd({ ...base, questions: "{no json" }));
    expect(broken.success).toBe(false);
    const none = botOptionFromFormData(fd(base));
    expect(none.success && none.data.questions).toEqual([]);
  });
});
