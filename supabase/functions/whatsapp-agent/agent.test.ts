import { describe, expect, it } from "vitest";
import { type AgentSettings, type CallClaude, type ClaudeResponse, applyTool, buildSystem, checkExpectations, runAgent, stripMarkdown } from "./agent";

const settings: AgentSettings = {
  model: "claude-sonnet-4-5",
  assistant_name: "Asistente de MAYA",
  persona: "Amable, de usted.",
  goal: "Reunir datos y registrar.",
  required_fields: [
    { key: "nombre", label: "Nombre", required: true },
    { key: "ubicacion", label: "Ciudad", required: true },
    { key: "correo", label: "Correo", required: false },
  ],
  handoff_rules: "Quejas.",
  forbidden: "Precios.",
  closing_instruction: "Un asesor le contactará.",
  max_turns: 10,
};

/** Simula a Claude con respuestas en orden. */
function fake(responses: ClaudeResponse[]): CallClaude & { calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  const fn = (async (body: Record<string, unknown>) => {
    calls.push(body);
    const r = responses.shift();
    if (!r) throw new Error("sin respuesta");
    return r;
  }) as CallClaude & { calls: Record<string, unknown>[] };
  fn.calls = calls;
  return fn;
}
const text = (t: string): ClaudeResponse => ({ content: [{ type: "text", text: t }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } });
const tool = (name: string, input: Record<string, unknown>, id = "t1"): ClaudeResponse => ({ content: [{ type: "tool_use", id, name, input }], stop_reason: "tool_use", usage: { input_tokens: 10, output_tokens: 5 } });

describe("asistente de IA", () => {
  it("incluye datos conocidos y base de conocimiento en las instrucciones", () => {
    const s = buildSystem(settings, [{ category: "empresa", title: "Quiénes somos", content: "Importadores", questions: ["¿qué venden?"], keywords: [] }], { data: { nombre: "Ana" } });
    expect(s).toContain("nombre: Ana");
    expect(s).toContain("Quiénes somos");
    expect(s).toContain("REGLAS FIJAS");
  });

  it("no registra si faltan datos obligatorios", () => {
    const state = { data: { nombre: "Ana" } };
    const events: never[] = [];
    const r = applyTool("registrar_prospecto", { resumen: "x" }, settings, state, events);
    expect(r.is_error).toBe(true);
    expect(r.content).toContain("Ciudad");
  });

  it("solo guarda campos permitidos", () => {
    const state = { data: {} as Record<string, string> };
    applyTool("actualizar_datos", { nombre: "  Ana  ", hack: "x" }, settings, state, []);
    expect(state.data).toEqual({ nombre: "Ana" });
  });

  it("guarda datos, registra y escribe el mensaje final", async () => {
    const call = fake([tool("actualizar_datos", { nombre: "Ana", ubicacion: "León" }), tool("registrar_prospecto", { resumen: "Cocina" }, "t2"), text("Gracias, Ana. Un asesor le contactará.")]);
    const r = await runAgent({ settings, knowledge: [], history: [{ role: "cliente", text: "Soy Ana de León" }], state: { data: {} }, call });
    expect(r.state.outcome).toBe("prospecto");
    expect(r.events.map((e) => e.type)).toEqual(["datos", "prospecto"]);
    expect(r.reply).toContain("asesor");
    expect(r.usage.input).toBe(30);
  });

  it("pasa a persona cuando lo pide la herramienta", async () => {
    const call = fake([tool("pedir_ayuda", { motivo: "Queja", resumen: "Pedido roto" }), text("Lo confirmo con el equipo.")]);
    const r = await runAgent({ settings, knowledge: [], history: [{ role: "cliente", text: "Llegó roto" }], state: { data: {} }, call });
    expect(r.state.outcome).toBe("ayuda");
    expect(checkExpectations(r, { debe_pasar_a_humano: true }).ok).toBe(true);
  });

  it("une turnos seguidos del mismo lado y empieza con la persona", async () => {
    const call = fake([text("Hola")]);
    await runAgent({ settings, knowledge: [], history: [{ role: "asistente", text: "x" }, { role: "cliente", text: "a" }, { role: "cliente", text: "b" }], state: { data: {} }, call });
    const msgs = call.calls[0].messages as { role: string; content: unknown[] }[];
    expect(msgs).toHaveLength(1);
    expect(msgs[0].role).toBe("user");
    expect(msgs[0].content).toHaveLength(2);
  });

  it("pasa a persona si la conversación es demasiado larga", async () => {
    const history = Array.from({ length: 11 }, () => ({ role: "cliente" as const, text: "hola" }));
    const r = await runAgent({ settings, knowledge: [], history, state: { data: {} }, call: fake([]) });
    expect(r.forcedHandoff).toBe(true);
  });

  it("revisa lo que no debe decir", () => {
    const r = { reply: "El precio es $500", state: { data: {} }, events: [], usage: { input: 0, output: 0 }, model: "m" };
    expect(checkExpectations(r, { no_debe_decir: ["$"] }).problems).toEqual(["Dijo «$»"]);
  });

  it("limpia Markdown para WhatsApp", () => {
    expect(stripMarkdown("## Hola\n**negrita**")).toBe("Hola\n*negrita*");
  });
});
