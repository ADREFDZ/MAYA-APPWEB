import { describe, expect, it } from "vitest";
import { addDays, daysBetween, followBucket, leadTitle } from "./display";

describe("CRM: nombre del lead en dos líneas", () => {
  it("usa contacto, empresa y proyecto si existen", () => {
    expect(leadTitle({ name: "x", contact_name: "Ana Torres", company: "Estudio Norte", project: "Casa Valle" })).toEqual({ title: "Ana Torres", sub: "Estudio Norte · Casa Valle" });
  });
  it("lee el formato de Monday Empresa / Persona / Proyecto", () => {
    expect(leadTitle({ name: "Rug Studio / Verónica Ruiz / ROD project" })).toEqual({ title: "Verónica Ruiz", sub: "Rug Studio · ROD project" });
  });
  it("con dos partes: persona y proyecto", () => {
    expect(leadTitle({ name: "Brenda revilla / Molino" })).toEqual({ title: "Brenda revilla", sub: "Molino" });
  });
  it("quita la empresa si repite a la persona", () => {
    expect(leadTitle({ name: "Hugo / Hugo ORTIZ HERNANDEZ / Villa Sr" })).toEqual({ title: "Hugo ORTIZ HERNANDEZ", sub: "Villa Sr" });
  });
  it("un nombre simple queda igual", () => {
    expect(leadTitle({ name: "test" })).toEqual({ title: "test", sub: "" });
    expect(leadTitle({ name: "" })).toEqual({ title: "—", sub: "" });
  });
});

describe("CRM: urgencia del seguimiento", () => {
  const today = "2026-12-16";
  it("clasifica por fecha", () => {
    expect(followBucket("2026-12-10", today)).toBe("vencido");
    expect(followBucket("2026-12-16", today)).toBe("hoy");
    expect(followBucket("2026-12-23", today)).toBe("semana");
    expect(followBucket("2026-12-24", today)).toBe("despues");
    expect(followBucket(null, today)).toBe("sin_fecha");
    expect(followBucket("2026-12-16T10:00:00Z", today)).toBe("hoy");
  });
  it("suma días cruzando de mes y año", () => {
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    expect(daysBetween("2026-12-10", "2026-12-16")).toBe(6);
  });
});
