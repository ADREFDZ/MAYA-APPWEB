import { describe, expect, it } from "vitest";
import { checkFile, kindFor, toRecipient, windowOpen } from "./rules";

describe("bandeja · reglas de envío", () => {
  it("elige el tipo de WhatsApp por el tipo de archivo", () => {
    expect(kindFor("image/jpeg")).toBe("image");
    expect(kindFor("image/webp")).toBe("document");
    expect(kindFor("video/mp4")).toBe("video");
    expect(kindFor("audio/ogg; codecs=opus")).toBe("audio");
    expect(kindFor("application/pdf")).toBe("document");
  });
  it("respeta los límites de WhatsApp", () => {
    expect(checkFile("image/png", 4 * 1024 * 1024)).toBeNull();
    expect(checkFile("image/png", 6 * 1024 * 1024)).toMatch(/5 MB/);
    expect(checkFile("application/pdf", 90 * 1024 * 1024)).toBeNull();
    expect(checkFile("video/mp4", 20 * 1024 * 1024)).toMatch(/16 MB/);
    expect(checkFile("application/pdf", 0)).toMatch(/vacío/);
  });
  it("convierte el wa_id de México al formato de envío", () => {
    expect(toRecipient("5214770000000")).toBe("524770000000");
    expect(toRecipient("15550000000")).toBe("15550000000");
  });
  it("ventana de 24 h", () => {
    const now = new Date("2026-12-11T12:00:00Z");
    expect(windowOpen("2026-12-11T13:00:00Z", now)).toBe(true);
    expect(windowOpen("2026-12-11T11:00:00Z", now)).toBe(false);
    expect(windowOpen(null, now)).toBe(false);
  });
});

import { checkTemplateParams, renderTemplate, templateSlots } from "./rules";

describe("bandeja · plantillas", () => {
  it("cuenta y llena los huecos", () => {
    expect(templateSlots("Hola {{1}}, su asesor {{2}} le escribe")).toBe(2);
    expect(templateSlots("Sin huecos")).toBe(0);
    expect(renderTemplate("Hola {{1}}, soy {{2}}", ["Ana", "Raquel"])).toBe("Hola Ana, soy Raquel");
  });
  it("valida los datos", () => {
    expect(checkTemplateParams("Hola {{1}}", ["Ana"]).ok).toBe(true);
    expect(checkTemplateParams("Hola {{1}}", []).ok).toBe(false);
    expect(checkTemplateParams("Hola {{1}}", [" "]).ok).toBe(false);
    expect(checkTemplateParams("Hola {{1}}", ["Ana\nRuiz"]).ok).toBe(false);
  });
});
