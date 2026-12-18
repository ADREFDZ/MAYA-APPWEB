import { describe, expect, it } from "vitest";
import { MONDAY, columnValues, comments, itemName, todayMx, type LeadInput } from "./build";

// Datos inventados para pruebas.
const base: LeadInput = {
  displayName: "Ana Prueba", location: "León, Gto.", phoneE164: "+524770000000", profile: "Interiorista",
  summary: "Busca mármol para cocina.", notes: null, data: { nombre: "Ana", necesidad: "Cotizar cocina", empresa: "Estudio X", material: "Calacatta" },
  adHeadline: null, mondayUserId: 123, today: "2026-12-18",
};

describe("monday · lead", () => {
  it("arma el nombre como el CRM", () => {
    expect(itemName(base)).toBe("Ana Prueba / León, Gto.");
    expect(itemName({ ...base, displayName: null, data: {}, location: null })).toBe("Prospecto WhatsApp");
  });
  it("llena las columnas del tablero", () => {
    const v = columnValues(base);
    expect(v[MONDAY.col.estatus]).toEqual({ label: "1. POR CONTACTAR" });
    expect(v[MONDAY.col.origen]).toEqual({ label: "MAYA | WhatsApp Business" });
    expect(v[MONDAY.col.vendedor]).toEqual({ personsAndTeams: [{ id: 123, kind: "person" }] });
    expect(v[MONDAY.col.proyecto]).toBe("Cotizar cocina");
    expect(v[MONDAY.col.telefono]).toEqual({ phone: "524770000000", countryShortName: "MX" });
    expect(v[MONDAY.col.fechaAsignacion]).toEqual({ date: "2026-12-18" });
  });
  it("sin vendedor ni correo válido no manda esas columnas", () => {
    const v = columnValues({ ...base, mondayUserId: null, data: { correo: "no-es-correo" } });
    expect(v[MONDAY.col.vendedor]).toBeUndefined();
    expect(v[MONDAY.col.correo]).toBeUndefined();
  });
  it("comentarios con perfil, ubicación, datos extra y resumen", () => {
    const t = comments(base);
    expect(t).toContain("Perfil: Interiorista");
    expect(t).toContain("Material: Calacatta");
    expect(t).toContain("Resumen del asistente");
  });
  it("fecha en hora de México", () => {
    expect(todayMx(new Date("2026-12-19T03:00:00Z"))).toBe("2026-12-18");
  });
});
