import { describe, expect, it } from "vitest";
import {
  HISTORY_DECLINED_CODE,
  historyFinished,
  messageBody,
  parseAccountUpdate,
  parseEchoes,
  parseHistory,
  parseStateSync,
  pauseAfterHumanReply,
} from "./coexistence";

// Datos inventados con la forma de los webhooks de coexistencia (sin números reales).
const BIZ = "5210000000000";

describe("coexistencia · ecos", () => {
  it("guarda lo que el negocio contestó desde el celular, ligado al cliente (to)", () => {
    const out = parseEchoes({
      message_echoes: [{ from: BIZ, to: "5219990000001", id: "wamid.E1", timestamp: "1700000000", type: "text", text: { body: "Hola, ¿qué material buscas?" } }],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "wamid.E1", customerWaId: "5219990000001", direction: "out", body: "Hola, ¿qué material buscas?" });
    expect(out[0].at.toISOString()).toBe(new Date(1700000000 * 1000).toISOString());
  });
  it("ignora ecos sin id o sin destinatario", () => {
    expect(parseEchoes({ message_echoes: [{ from: BIZ, type: "text" }, { id: "x", from: BIZ }] })).toEqual([]);
    expect(parseEchoes({})).toEqual([]);
  });
});

describe("coexistencia · contactos", () => {
  it("lee altas y bajas de la agenda", () => {
    const out = parseStateSync({
      state_sync: [
        { type: "contact", contact: { full_name: "Cliente Prueba", first_name: "Cliente", phone_number: "+52 1 999 000 0002" }, action: "add" },
        { type: "contact", contact: { phone_number: "5219990000003" }, action: "remove" },
        { type: "otro", contact: { phone_number: "1" } },
      ],
    });
    expect(out).toEqual([
      { waId: "5219990000002", name: "Cliente Prueba", action: "add" },
      { waId: "5219990000003", name: null, action: "remove" },
    ]);
  });
});

describe("coexistencia · historial", () => {
  it("separa entrantes y salientes por el número del negocio", () => {
    const [chunk] = parseHistory(
      {
        history: [{
          metadata: { phase: 2, chunk_order: 1, progress: 100 },
          threads: [{
            id: "5219990000004",
            messages: [
              { from: "5219990000004", id: "wamid.H1", timestamp: "1700000000", type: "text", text: { body: "¿Tienen mármol?" }, history_context: { status: "READ" } },
              { from: BIZ, id: "wamid.H2", timestamp: "1700000100", type: "image", image: { caption: "Catálogo" } },
            ],
          }],
        }],
      },
      BIZ,
    );
    expect(chunk.messages.map((m) => [m.id, m.direction, m.body, m.status])).toEqual([
      ["wamid.H1", "in", "¿Tienen mármol?", "read"],
      ["wamid.H2", "out", "[image] Catálogo", null],
    ]);
    expect(historyFinished(chunk)).toBe(true);
  });
  it("reporta cuando no se aceptó compartir el historial", () => {
    const [chunk] = parseHistory({ history: [{ errors: [{ code: HISTORY_DECLINED_CODE, title: "declined" }] }] }, BIZ);
    expect(chunk.errorCode).toBe(HISTORY_DECLINED_CODE);
    expect(chunk.messages).toEqual([]);
  });
  it("una parte intermedia no marca el historial como terminado", () => {
    const [chunk] = parseHistory({ history: [{ metadata: { phase: 0, chunk_order: 1, progress: 30 }, threads: [] }] }, BIZ);
    expect(historyFinished(chunk)).toBe(false);
  });
});

describe("coexistencia · avisos de la cuenta", () => {
  it("detecta desconexión y reconexión", () => {
    expect(parseAccountUpdate({ event: "PARTNER_REMOVED", disconnection_info: { reason: "USER_ACTION" } })).toEqual({ event: "PARTNER_REMOVED", reason: "USER_ACTION", connected: false });
    expect(parseAccountUpdate({ event: "ACCOUNT_RECONNECTED" }).connected).toBe(true);
    expect(parseAccountUpdate({ event: "VERIFIED_ACCOUNT" }).connected).toBeNull();
  });
});

describe("coexistencia · utilidades", () => {
  it("texto de botones y tipos sin texto", () => {
    expect(messageBody({ type: "interactive", interactive: { button_reply: { title: "Arquitecto" } } })).toBe("Arquitecto");
    expect(messageBody({ type: "sticker" })).toBe("[sticker]");
  });
  it("la pausa del bot dura al menos un día", () => {
    const at = new Date("2026-11-24T12:00:00Z");
    expect(pauseAfterHumanReply(at, 3).toISOString()).toBe("2026-11-27T12:00:00.000Z");
    expect(pauseAfterHumanReply(at, 0).toISOString()).toBe("2026-11-25T12:00:00.000Z");
  });
});
