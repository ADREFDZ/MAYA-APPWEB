import { describe, expect, it } from "vitest";
import { catalogOptions, historyFromMessages, parseReferral, pickKnownContact, startOfDayIso, toAgentContext } from "./context";

describe("contexto del asistente", () => {
  it("da códigos cortos a los catálogos y no expone ids", () => {
    const { options, idByCode } = catalogOptions([
      { id: "uuid-1", title: "Mármoles", description: "Blancos y grises", file_name: "marmoles.pdf" },
      { id: "uuid-2", title: "Cuarcitas", description: "", file_name: "cuarcitas.pdf" },
    ]);
    expect(options.map((o) => o.code)).toEqual(["C1", "C2"]);
    expect(JSON.stringify(options)).not.toContain("uuid");
    expect(idByCode.get("C2")).toBe("uuid-2");
  });

  it("reconoce al contacto con asesor activo y solo da su nombre de pila", () => {
    const k = pickKnownContact([{ first_name: "Ana María", owner_id: "u1" }], [], new Set(["u1"]));
    expect(k).toEqual({ firstName: "Ana", hasAdvisor: true, ownerId: "u1" });
    const lead = pickKnownContact([], [{ name: "Luis / León", owner_id: "u9", created_at: "2026-11-01" }], new Set(["u1"]));
    expect(lead).toEqual({ firstName: "Luis", hasAdvisor: false, ownerId: null });
    expect(pickKnownContact([], [], new Set())).toBeNull();
  });

  it("no usa como nombre algo raro", () => {
    expect(pickKnownContact([{ first_name: "<script>", owner_id: null }], [], new Set())?.firstName).toBeNull();
  });

  it("arma el historial solo con texto y con roles correctos", () => {
    const h = historyFromMessages([
      { direction: "in", author: "customer", msg_type: "text", body: "Hola", created_at: "1" },
      { direction: "out", author: "agent_ai", msg_type: "text", body: "¿En qué ciudad?", created_at: "2" },
      { direction: "out", author: "business_app", msg_type: "text", body: "Le marco", created_at: "3" },
      { direction: "in", author: "customer", msg_type: "image", body: "", created_at: "4" },
    ]);
    expect(h.map((t) => t.role)).toEqual(["cliente", "asistente", "equipo"]);
  });

  it("limpia el anuncio de origen", () => {
    const r = parseReferral({ source_type: "ad", source_id: "120", headline: "Mármol\u0000 italiano", ctwa_clid: "abc", source_url: "https://evil.com/x", extra: "no" });
    expect(r).toEqual({ source_type: "ad", source_id: "120", headline: "Mármol  italiano", ctwa_clid: "abc" });
    expect(parseReferral({ source_url: "https://fb.me/abc" })).toEqual({ source_url: "https://fb.me/abc" });
    expect(parseReferral(null)).toBeNull();
  });

  it("normaliza los dominios permitidos", () => {
    expect(toAgentContext({ allowed_domains: ["https://www.MayaStone.mx/colecciones", ""] }, [], null).allowedDomains).toEqual(["mayastone.mx"]);
  });

  it("calcula el inicio del día en México", () => {
    const iso = startOfDayIso("America/Mexico_City", new Date("2026-11-30T18:30:00Z"));
    expect(iso).toBe("2026-11-30T06:00:00.000Z");
  });
});
