import { describe, expect, it } from "vitest";
import {
  BUTTON_IDS,
  DEFAULT_MESSAGES,
  OPTION_ID_PREFIX,
  REGION_DESCRIPTIONS,
  REGION_ROW_PREFIX,
  decide,
  isWithinHours,
  matchRegion,
  menuMode,
  normalizeText,
  render,
  resolveMessages,
  resolveOptions,
  selectOption,
  waIdToE164,
  wantsHuman,
  answersSummary,
  recordAnswer,
  resolveQuestions,
  type BotFlow,
  type BusinessHours,
  type ConversationState,
  type MenuOption,
  type MenuOptionRow,
  type RegionAlias,
} from "./flow";

const CENTRO = "r-centro";
const NORTE = "r-norte";
const BAJIO = "r-bajio";
const SURESTE = "r-sureste";
const OCC = "r-occ";

const aliases: RegionAlias[] = [
  { normalized: "ciudad de mexico", regionId: CENTRO },
  { normalized: "cdmx", regionId: CENTRO },
  { normalized: "estado de mexico", regionId: CENTRO },
  { normalized: "nuevo leon", regionId: NORTE },
  { normalized: "monterrey", regionId: NORTE },
  { normalized: "baja california", regionId: NORTE },
  { normalized: "baja california sur", regionId: NORTE },
  { normalized: "leon", regionId: BAJIO },
  { normalized: "guanajuato", regionId: BAJIO },
  { normalized: "san luis potosi", regionId: BAJIO },
  { normalized: "quintana roo", regionId: SURESTE },
  { normalized: "tulum", regionId: SURESTE },
  { normalized: "jalisco", regionId: OCC },
];
const regions = [
  { id: CENTRO, name: "Centro" },
  { id: NORTE, name: "Norte" },
  { id: BAJIO, name: "Bajío" },
  { id: SURESTE, name: "Sureste" },
  { id: OCC, name: "Occidente" },
];
const fresh: ConversationState = { step: "start", pausedUntil: null };
const at = (step: ConversationState["step"]): ConversationState => ({ step, pausedUntil: null });

describe("normalizeText", () => {
  it("quita acentos, signos y mayúsculas", () => {
    expect(normalizeText("  Querétaro, QRO.!! ")).toBe("queretaro qro");
    expect(normalizeText("Nuevo León")).toBe("nuevo leon");
  });
});

describe("matchRegion", () => {
  it("prefiere el alias más largo", () => {
    expect(matchRegion("Monterrey, Nuevo León", aliases)?.regionId).toBe(NORTE);
    expect(matchRegion("nuevo leon", aliases)?.regionId).toBe(NORTE);
    expect(matchRegion("León, Gto", aliases)?.regionId).toBe(BAJIO);
    expect(matchRegion("baja california sur", aliases)?.normalized).toBe("baja california sur");
  });
  it("solo palabras completas", () => {
    expect(matchRegion("Napoleón 45", aliases)).toBeNull();
  });
  it("reconoce frases", () => {
    expect(matchRegion("Es una casa en Tulum, Quintana Roo", aliases)?.regionId).toBe(SURESTE);
    expect(matchRegion("estamos en la cdmx", aliases)?.regionId).toBe(CENTRO);
  });
  it("sin coincidencia", () => {
    expect(matchRegion("Madrid", aliases)).toBeNull();
    expect(matchRegion("", aliases)).toBeNull();
  });
});

const options: MenuOption[] = [
  { id: "a1", title: "Cotizar proyecto", description: null, action: "ubicacion", reply: "¿Dónde?", routingContactId: null, keywords: ["cotizar", "precio", "marmol"], questions: [] },
  { id: "b2", title: "Soy proveedor", description: null, action: "registro", reply: "Compras", routingContactId: "rc-compras", keywords: ["proveedor", "fabricantes", "ofrecer"], questions: [] },
  { id: "c3", title: "Showroom", description: "Dirección y horario", action: "mensaje", reply: "Estamos en León", routingContactId: null, keywords: ["direccion", "ubicados"], questions: [] },
  { id: "d4", title: "Otro tema", description: null, action: "chat", reply: "Un asesor le escribe", routingContactId: null, keywords: [], questions: [] },
];

describe("selectOption", () => {
  it("por botón, lista e ids anteriores", () => {
    expect(selectOption({ kind: "button", id: `${OPTION_ID_PREFIX}b2`, title: "Soy proveedor" }, options)?.id).toBe("b2");
    expect(selectOption({ kind: "list", id: `${OPTION_ID_PREFIX}c3`, title: "Showroom" }, options)?.id).toBe("c3");
    expect(selectOption({ kind: "button", id: BUTTON_IDS.proveedor, title: "Soy proveedor" }, options)?.id).toBe("b2");
  });
  it("por número, título o palabras clave", () => {
    expect(selectOption({ kind: "text", text: "3" }, options)?.id).toBe("c3");
    expect(selectOption({ kind: "text", text: "showroom por favor" }, options)?.id).toBe("c3");
    expect(selectOption({ kind: "text", text: "Quiero cotizar mármol para un proyecto" }, options)?.id).toBe("a1");
    expect(selectOption({ kind: "text", text: "Somos fabricantes y queremos ofrecer productos" }, options)?.id).toBe("b2");
    expect(selectOption({ kind: "text", text: "hola buenas tardes" }, options)).toBeNull();
    expect(selectOption({ kind: "text", text: "9" }, options)).toBeNull();
  });
});

describe("resolveOptions", () => {
  const row = (o: Partial<MenuOptionRow>): MenuOptionRow => ({ id: "x", title: "T", description: null, action: "mensaje", reply: "R", routing_contact_id: null, keywords: [], is_active: true, ...o });
  it("filtra inactivas o inválidas y limita a 10", () => {
    const rows = [row({ id: "1" }), row({ id: "2", is_active: false }), row({ id: "3", action: "otra" }), ...Array.from({ length: 12 }, (_, i) => row({ id: `n${i}` }))];
    const out = resolveOptions(rows);
    expect(out[0].id).toBe("1");
    expect(out.some((o) => o.id === "2" || o.id === "3")).toBe(false);
    expect(out).toHaveLength(10);
  });
  it("sin opciones usa el menú por omisión", () => {
    expect(resolveOptions([]).map((o) => o.action)).toEqual(["ubicacion", "registro", "chat"]);
  });
  it("botones hasta 3, lista de 4 en adelante", () => {
    expect(menuMode(3)).toBe("buttons");
    expect(menuMode(4)).toBe("list");
  });
});

describe("wantsHuman", () => {
  it("detecta petición de persona", () => {
    expect(wantsHuman("Quiero hablar con una persona")).toBe(true);
    expect(wantsHuman("¿me pueden comunicar con un asesor?")).toBe(true);
    expect(wantsHuman("hola")).toBe(false);
  });
});

describe("decide", () => {
  const d = (st: ConversationState, input: Parameters<typeof decide>[1]) => decide(st, input, aliases, regions, options);
  it("primer mensaje → menú", () => {
    expect(d(fresh, { kind: "text", text: "Hola" })).toMatchObject({ type: "send_menu", retry: false });
  });
  it("opción elegida", () => {
    expect(d(at("awaiting_intent"), { kind: "button", id: `${OPTION_ID_PREFIX}c3`, title: "Showroom" })).toMatchObject({ type: "option", option: { id: "c3" } });
  });
  it("ubicación → región", () => {
    expect(d(at("awaiting_location"), { kind: "text", text: "Monterrey" })).toMatchObject({ type: "register_prospect", regionId: NORTE });
  });
  it("ubicación desconocida → lista de regiones → elección", () => {
    expect(d(at("awaiting_location"), { kind: "text", text: "Madrid" })).toMatchObject({ type: "ask_region", locationText: "Madrid" });
    expect(d(at("awaiting_region"), { kind: "list", id: `${REGION_ROW_PREFIX}${SURESTE}`, title: "Sureste" })).toMatchObject({ type: "register_prospect", regionId: SURESTE });
  });
  it("sin región tras la lista → se registra sin región", () => {
    const r = d(at("awaiting_region"), { kind: "text", text: "no sé" });
    expect(r).toMatchObject({ type: "register_prospect", locationText: "no sé" });
    expect(r.type === "register_prospect" && r.regionId).toBeFalsy();
  });
  it("tocar otra opción mientras pide ubicación", () => {
    expect(d(at("awaiting_location"), { kind: "button", id: `${OPTION_ID_PREFIX}b2`, title: "Soy proveedor" })).toMatchObject({ type: "option", option: { id: "b2" } });
  });
  it("respuesta no clara → repite menú", () => {
    expect(d(at("awaiting_intent"), { kind: "text", text: "hola?" })).toMatchObject({ type: "send_menu", retry: true });
  });
  it("pedir persona en cualquier paso → chat", () => {
    expect(d(at("awaiting_location"), { kind: "text", text: "quiero hablar con un asesor" })).toMatchObject({ type: "handoff" });
  });
  it("en pausa no contesta; al vencer reinicia", () => {
    const now = new Date("2026-11-10T12:00:00Z");
    const paused = { step: "done" as const, pausedUntil: new Date("2026-11-12T00:00:00Z") };
    expect(decide(paused, { kind: "text", text: "hola" }, aliases, regions, options, now)).toEqual({ type: "ignore", reason: "paused" });
    const expired = { step: "done" as const, pausedUntil: new Date("2026-11-01T00:00:00Z") };
    expect(decide(expired, { kind: "text", text: "hola" }, aliases, regions, options, now).type).toBe("send_menu");
  });
});

describe("utilidades", () => {
  it("wa_id de México a E.164", () => {
    expect(waIdToE164("5214771234567")).toBe("+524771234567");
    expect(waIdToE164("524771234567")).toBe("+524771234567");
    expect(waIdToE164("15556227784")).toBe("+15556227784");
  });
  it("descripciones de región caben en WhatsApp (≤72)", () => {
    for (const d of Object.values(REGION_DESCRIPTIONS)) expect(d.length).toBeLessThanOrEqual(72);
  });
});

describe("mensajes configurables", () => {
  it("usa los textos guardados", () => {
    const m = resolveMessages([
      { key: "bienvenida", body: "Hola, ¿en qué le ayudamos?", buttons: null, list_button: "Ver menú", is_active: true },
      { key: "despedida", body: "Hasta pronto", buttons: null, list_button: null, is_active: true },
    ]);
    expect(m.bienvenida.body).toBe("Hola, ¿en qué le ayudamos?");
    expect(m.bienvenida.listButton).toBe("Ver menú");
    expect(m.despedida).toMatchObject({ body: "Hasta pronto", active: true });
  });
  it("ignora textos vacíos", () => {
    const m = resolveMessages([{ key: "pedir_region", body: "   ", buttons: null, list_button: "Un texto demasiado largo aquí", is_active: true }]);
    expect(m.pedir_region.body).toBe(DEFAULT_MESSAGES.pedir_region.body);
    expect(m.pedir_region.listButton).toBe("Ver regiones");
  });
  it("reemplaza variables", () => {
    expect(render("Contacto de {nombre}, región {region}.", { nombre: "Raquel", region: "Bajío" })).toBe("Contacto de Raquel, región Bajío.");
    expect(render("Hola {nombre} gracias", {})).toBe("Hola gracias");
  });
});

describe("horario", () => {
  const hours: BusinessHours = { "1": ["09:00", "18:00"], "6": ["10:00", "14:00"] };
  const tz = "America/Mexico_City"; // UTC-6
  it("dentro y fuera de horario", () => {
    expect(isWithinHours({ ...hours }, tz, new Date("2026-11-09T16:00:00Z"))).toBe(true); // lunes 10:00
    expect(isWithinHours({ ...hours }, tz, new Date("2026-11-10T01:00:00Z"))).toBe(false); // lunes 19:00
    expect(isWithinHours({ ...hours }, tz, new Date("2026-11-10T16:00:00Z"))).toBe(false); // martes cerrado
    expect(isWithinHours({ ...hours }, tz, new Date("2026-11-14T19:30:00Z"))).toBe(true); // sábado 13:30
  });
});

describe("preguntas del menú", () => {
  it("acepta solo claves conocidas, sin repetir y máximo 3", () => {
    const q = resolveQuestions([
      { key: "empresa", text: " ¿Empresa? " },
      { key: "hack", text: "x" },
      { key: "empresa", text: "otra" },
      { key: "ofrece", text: "" },
      { key: "ofrece", text: "¿Qué ofrece?" },
      { key: "origen", text: "¿De dónde?" },
      { key: "correo", text: "¿Correo?" },
    ]);
    expect(q).toEqual([
      { key: "empresa", text: "¿Empresa?" },
      { key: "ofrece", text: "¿Qué ofrece?" },
      { key: "origen", text: "¿De dónde?" },
    ]);
    expect(resolveQuestions(null)).toEqual([]);
    expect(resolveQuestions("x")).toEqual([]);
  });

  it("guarda cada respuesta en orden y avisa cuando terminó", () => {
    const flow: BotFlow = {
      pending: { kind: "area", text: "Gracias", profile: "Proveedor", menuOptionId: null, regionId: null, locationText: null, suggestedId: null, reason: "r" },
      questions: [{ key: "empresa", text: "¿Empresa?" }, { key: "ofrece", text: "¿Qué ofrece?" }],
      answers: {},
    };
    const a = recordAnswer(flow, "  Mármoles   del Norte ");
    expect(a.flow.answers).toEqual({ empresa: "Mármoles del Norte" });
    expect(a.next?.key).toBe("ofrece");
    const b = recordAnswer(a.flow, "x".repeat(400));
    expect(b.next).toBeNull();
    expect(b.flow.answers.ofrece).toHaveLength(300);
    expect(answersSummary({ ...b.flow, answers: { empresa: "MN", ofrece: "Ónix" } })).toBe("Empresa: MN · Ofrece: Ónix");
  });

  it("en espera de respuesta, el texto es la respuesta y otra opción cambia de rumbo", () => {
    const st: ConversationState = { step: "awaiting_answer", pausedUntil: null };
    expect(decide(st, { kind: "text", text: "Granitos SA" }, [], [], options)).toEqual({ type: "answer", text: "Granitos SA" });
    expect(decide(st, { kind: "other", label: "documento" }, [], [], options)).toEqual({ type: "answer", text: "(documento)" });
    const d = decide(st, { kind: "button", id: `${OPTION_ID_PREFIX}d4`, title: "Otro tema" }, [], [], options);
    expect(d.type).toBe("option");
  });
});
