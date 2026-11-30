// Coexistencia (número en la app de WhatsApp Business y en la API a la vez).
// Funciones puras para leer los webhooks propios de coexistencia; sin acceso a red ni base.
// Campos (App Dashboard → WhatsApp → Configuración):
//   smb_message_echoes  lo que el administrador contesta desde el celular o un dispositivo vinculado
//   smb_app_state_sync  contactos de la agenda del celular (add / remove)
//   history             historial de chats (hasta 180 días, sin grupos), en partes
//   account_update      avisos de desconexión (PARTNER_REMOVED, ACCOUNT_OFFBOARDED, ACCOUNT_RECONNECTED)

export type Json = Record<string, unknown>;

/** Mensaje simplificado listo para guardarse en `messages`. */
export type SimpleMessage = {
  id: string;
  /** wa_id del cliente (la otra persona de la conversación). */
  customerWaId: string;
  direction: "in" | "out";
  type: string;
  body: string;
  at: Date;
  status: string | null;
  raw: Json;
};

export type ContactSync = { waId: string; name: string | null; action: "add" | "remove" };

export type HistoryChunk = {
  phase: number | null;
  chunkOrder: number | null;
  progress: number | null;
  messages: SimpleMessage[];
  /** Código de error de Meta (2593109 = el negocio no aceptó compartir el historial). */
  errorCode: number | null;
  errorText: string | null;
};

export type AccountEvent = { event: string; reason: string | null; connected: boolean | null };

export const HISTORY_DECLINED_CODE = 2593109;

const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const asArray = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const asObj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});

/** Texto legible de un mensaje de Meta (texto, botón, lista o «[tipo]»). */
export function messageBody(m: Json): string {
  const type = String(m.type ?? "");
  const text = asObj(m.text).body;
  if (typeof text === "string") return text;
  const inter = asObj(m.interactive);
  const reply = asObj(inter.button_reply ?? inter.list_reply);
  if (typeof reply.title === "string") return reply.title;
  const button = asObj(m.button);
  if (typeof button.text === "string") return button.text;
  const media = asObj(m[type]);
  if (typeof media.caption === "string" && media.caption) return `[${type}] ${media.caption}`;
  return `[${type || "mensaje"}]`;
}

function toDate(ts: unknown): Date {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date();
}

/** Ecos: mensajes que el negocio envió desde la app (from = negocio, to = cliente). */
export function parseEchoes(value: Json): SimpleMessage[] {
  return asArray(value.message_echoes)
    .filter((m) => typeof m.id === "string" && digits(m.to))
    .map((m) => ({
      id: String(m.id),
      customerWaId: digits(m.to),
      direction: "out" as const,
      type: String(m.type ?? "text"),
      body: messageBody(m),
      at: toDate(m.timestamp),
      status: "sent",
      raw: m,
    }));
}

/** Contactos de la agenda del celular. */
export function parseStateSync(value: Json): ContactSync[] {
  const out: ContactSync[] = [];
  for (const item of asArray(value.state_sync)) {
    if (item.type !== undefined && item.type !== "contact") continue;
    const c = asObj(item.contact);
    const waId = digits(c.phone_number);
    if (!waId) continue;
    const name = [c.full_name, c.first_name].find((v) => typeof v === "string" && v.trim()) as string | undefined;
    out.push({ waId, name: name?.trim() ?? null, action: item.action === "remove" ? "remove" : "add" });
  }
  return out;
}

/**
 * Historial. Cada hilo es una conversación con un cliente (thread.id = wa_id del cliente).
 * Un mensaje es saliente si lo envió el número del negocio (`businessDigits`) o si `from` no es el cliente.
 */
export function parseHistory(value: Json, businessDigits: string): HistoryChunk[] {
  return asArray(value.history).map((h) => {
    const meta = asObj(h.metadata);
    const err = asArray(h.errors)[0];
    const messages: SimpleMessage[] = [];
    for (const thread of asArray(asObj(h).threads)) {
      const customer = digits(thread.id);
      if (!customer) continue;
      for (const m of asArray(thread.messages)) {
        if (typeof m.id !== "string") continue;
        const from = digits(m.from);
        const outgoing = (businessDigits !== "" && from === businessDigits) || (from !== "" && from !== customer);
        messages.push({
          id: m.id,
          customerWaId: customer,
          direction: outgoing ? "out" : "in",
          type: String(m.type ?? "text"),
          body: messageBody(m),
          at: toDate(m.timestamp),
          status: typeof asObj(m.history_context).status === "string" ? String(asObj(m.history_context).status).toLowerCase() : null,
          raw: m,
        });
      }
    }
    const num = (v: unknown) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
    return {
      phase: num(meta.phase),
      chunkOrder: num(meta.chunk_order),
      progress: num(meta.progress),
      messages,
      errorCode: err ? num(err.code) : null,
      errorText: err ? String(err.message ?? err.title ?? "Error del historial") : null,
    };
  });
}

/** Avisos de la cuenta. connected: true/false si cambia la conexión; null si no aplica. */
export function parseAccountUpdate(value: Json): AccountEvent {
  const event = String(value.event ?? "").toUpperCase();
  const info = asObj(value.disconnection_info);
  const reason = typeof info.reason === "string" ? info.reason : Object.keys(info).length ? JSON.stringify(info).slice(0, 300) : null;
  if (event === "PARTNER_REMOVED" || event === "ACCOUNT_OFFBOARDED") return { event, reason, connected: false };
  if (event === "ACCOUNT_RECONNECTED") return { event, reason, connected: true };
  return { event, reason, connected: null };
}

/** El historial terminó cuando la fase 2 llega al 100 % (o el avance llega a 100). */
export function historyFinished(chunk: HistoryChunk): boolean {
  return chunk.progress !== null && chunk.progress >= 100 && (chunk.phase === null || chunk.phase >= 2);
}

/** Hasta cuándo se calla el bot cuando el administrador contesta desde el celular. */
export function pauseAfterHumanReply(at: Date, pauseDays: number): Date {
  return new Date(at.getTime() + Math.max(1, pauseDays) * 86400_000);
}
