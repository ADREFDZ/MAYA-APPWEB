import { describe, expect, it } from "vitest";
import { fromMeta, metaPayload, slugName, validateTemplate, variablesOf } from "./rules";

const base = { name: "seguimiento_cotizacion", category: "MARKETING", language: "es_MX", body: "Hola {{1}}, ¿seguimos con su proyecto en {{2}}? Quedamos atentos.", examples: ["Ana", "León"], buttons: ["Sí, me interesa", "Ahora no"] };

describe("plantillas", () => {
  it("valida una plantilla correcta y arma el JSON de Meta", () => {
    const v = validateTemplate(base);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(metaPayload(v.value)).toEqual({
      name: "seguimiento_cotizacion",
      language: "es_MX",
      category: "MARKETING",
      parameter_format: "POSITIONAL",
      components: [
        { type: "BODY", text: base.body, example: { body_text: [["Ana", "León"]] } },
        { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Sí, me interesa" }, { type: "QUICK_REPLY", text: "Ahora no" }] },
      ],
    });
  });

  it("rechaza nombres, huecos y botones inválidos", () => {
    expect(validateTemplate({ ...base, name: "Seguimiento 1" }).ok).toBe(false);
    expect(validateTemplate({ ...base, category: "OTRA" }).ok).toBe(false);
    expect(validateTemplate({ ...base, body: "Hola {{2}}, gracias." , examples: ["x"] }).ok).toBe(false);
    expect(validateTemplate({ ...base, body: "{{1}}, gracias por escribir." }).ok).toBe(false);
    expect(validateTemplate({ ...base, body: "Gracias por escribir, {{1}}." }).ok).toBe(false);
    expect(validateTemplate({ ...base, examples: ["Ana"] }).ok).toBe(false);
    expect(validateTemplate({ ...base, buttons: ["a", "b", "c", "d"] }).ok).toBe(false);
    expect(validateTemplate({ ...base, buttons: ["Sí", "sí"] }).ok).toBe(false);
    expect(validateTemplate({ ...base, buttons: ["x".repeat(26)] }).ok).toBe(false);
  });

  it("sin huecos no pide ejemplos", () => {
    const v = validateTemplate({ ...base, body: "Gracias por escribir a MAYA.", examples: [], buttons: [] });
    expect(v.ok && metaPayload(v.value).components).toEqual([{ type: "BODY", text: "Gracias por escribir a MAYA." }]);
  });

  it("utilidades", () => {
    expect(variablesOf("a {{1}} b {{ 2 }} {{1}}")).toEqual([1, 2, 1]);
    expect(slugName("Seguimiento Cotización!")).toBe("seguimiento_cotizacion");
  });

  it("lee lo que regresa Meta", () => {
    expect(
      fromMeta({
        id: "123",
        name: "hola",
        language: "es_MX",
        category: "MARKETING",
        status: "REJECTED",
        rejected_reason: "INVALID_FORMAT",
        components: [
          { type: "BODY", text: "Hola {{1}}.", example: { body_text: [["Ana"]] } },
          { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Sí" }, { type: "URL", text: "Web", url: "https://x" }] },
        ],
      }),
    ).toEqual({ meta_id: "123", name: "hola", language: "es_MX", category: "MARKETING", status: "REJECTED", body: "Hola {{1}}.", examples: ["Ana"], buttons: ["Sí"], rejected_reason: "INVALID_FORMAT" });
    expect(fromMeta({ id: "9", name: "x", status: "APPROVED", rejected_reason: "NONE", components: [] }).rejected_reason).toBeNull();
  });
});
