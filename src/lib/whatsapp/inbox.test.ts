import { describe, expect, it } from "vitest";
import {
  checkFile, contactName, conversationState, formatPhone, kindFor, matchesFilter, matchesSearch, messageText,
  safeFileName, upsertMessage, windowInfo, type InboxConversation, type InboxMessage,
} from "./inbox";

// Datos inventados para pruebas.
const conv = (p: Partial<InboxConversation> = {}): InboxConversation => ({
  id: "c1", status: "bot", needs_human: false, human_reason: null, taken_by: null, taken_at: null,
  last_message_at: "2026-12-11T10:00:00Z", last_message_preview: "Busco travertino", last_message_direction: "in",
  last_message_author: "customer", unread_count: 0, window_expires_at: null, location_text: "León", ai_summary: null,
  ai_state: null, ad_referral: null, identity_id: "i1", channel_id: "ch", created_at: "2026-12-11T09:00:00Z", ...p,
});
const msg = (p: Partial<InboxMessage>): InboxMessage => ({
  id: "m", conversation_id: "c1", direction: "in", author: "customer", msg_type: "text", body: "", status: null, error: null,
  sent_by: null, client_ref: null, media_path: null, media_mime: null, media_filename: null, media_size: null, media_status: null,
  created_at: "2026-12-11T10:00:00Z", ...p,
});

describe("bandeja · presentación", () => {
  it("formatea teléfonos de México", () => {
    expect(formatPhone("5214770000000")).toBe("+52 477 000 0000");
    expect(formatPhone("15550000000")).toBe("+15550000000");
  });
  it("prefiere el nombre de la agenda", () => {
    expect(contactName({ id: "i", display_name: "Ana", address_book_name: "Arq. Ana R.", external_id: "5214770000000" })).toBe("Arq. Ana R.");
    expect(contactName({ id: "i", display_name: null, address_book_name: null, external_id: "5214770000000" })).toBe("+52 477 000 0000");
  });
  it("estado de la conversación", () => {
    expect(conversationState(conv({ taken_by: "yo" }), "yo", {}).label).toBe("Atiendes tú");
    expect(conversationState(conv({ taken_by: "otra" }), "yo", { otra: "Ana" }).label).toBe("Atiende Ana");
    expect(conversationState(conv({ needs_human: true }), "yo", {}).label).toBe("Espera a una persona");
    expect(conversationState(conv({ needs_human: true, status: "human", human_reason: "Escribió alguien del equipo de MAYA (Raquel); el bot no contesta" }), "yo", {}).label).toBe("Equipo MAYA");
    expect(conversationState(conv({ ai_state: { data: {} } }), "yo", {}).label).toBe("Atiende la IA");
    expect(conversationState(conv(), "yo", {}).label).toBe("Menú del bot");
  });
  it("filtros y búsqueda", () => {
    expect(matchesFilter(conv({ unread_count: 2 }), "sin_leer", "yo")).toBe(true);
    expect(matchesFilter(conv({ needs_human: true, taken_by: "yo" }), "esperan", "yo")).toBe(false);
    expect(matchesFilter(conv({ taken_by: "yo" }), "mios", "yo")).toBe(true);
    expect(matchesFilter(conv({ ai_state: { data: {} } }), "ia", "yo")).toBe(true);
    expect(matchesFilter(conv(), "ia", "yo")).toBe(false);
    expect(matchesFilter(conv({ needs_human: true, human_reason: "Escribió alguien del equipo de MAYA (Raquel)" }), "equipo", "yo")).toBe(true);
    const id = { id: "i1", display_name: "Ana", address_book_name: null, external_id: "5214770000000" };
    expect(matchesSearch(conv(), id, "travertino")).toBe(true);
    expect(matchesSearch(conv(), id, "0000")).toBe(true);
    expect(matchesSearch(conv(), id, "mármol")).toBe(false);
  });
  it("ventana de 24 h", () => {
    const now = new Date("2026-12-11T10:00:00Z");
    expect(windowInfo("2026-12-12T09:18:00Z", now)).toEqual({ open: true, label: "Ventana abierta: puedes escribir libremente 23 h 18 min más" });
    expect(windowInfo("2026-12-11T09:00:00Z", now).open).toBe(false);
  });
  it("quita la etiqueta del archivo del texto", () => {
    expect(messageText({ body: "[imagen] Así es el acabado", media_path: "x", msg_type: "image" })).toBe("Así es el acabado");
    expect(messageText({ body: "[hola]", media_path: null, msg_type: "text" })).toBe("[hola]");
    expect(messageText({ body: "[documento] lista.pdf", media_path: "x", msg_type: "document", media_filename: "lista.pdf" })).toBe("");
  });
  it("el mensaje real reemplaza al temporal", () => {
    const tmp = msg({ id: "tmp-1", client_ref: "r1", direction: "out", author: "user", created_at: "2026-12-11T10:01:00Z" });
    const real = msg({ id: "real", client_ref: "r1", direction: "out", author: "user", created_at: "2026-12-11T10:01:01Z" });
    const out = upsertMessage(upsertMessage([msg({ id: "a" })], tmp), real);
    expect(out.map((m) => m.id)).toEqual(["a", "real"]);
  });
});

describe("bandeja · archivos", () => {
  it("tipos y límites", () => {
    expect(kindFor("image/heic")).toBe("document");
    expect(checkFile("image/jpeg", 6 * 1024 * 1024)).toMatch(/5 MB/);
    expect(checkFile("application/pdf", 50 * 1024 * 1024)).toBeNull();
  });
  it("nombre seguro", () => {
    expect(safeFileName("Catálogo Mármol 2026 (final).pdf")).toBe("Catalogo-Marmol-2026-final-.pdf");
    expect(safeFileName("../../x")).toBe(".-.-x");
  });
});
