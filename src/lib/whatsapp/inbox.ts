/**
 * Bandeja de WhatsApp: tipos y reglas puras (sin red). Las comparten la página y sus pruebas.
 * Las reglas de envío replican las de la Edge Function `whatsapp-enviar` (rules.ts): la función vuelve a validar.
 */

export type InboxConversation = {
  id: string;
  status: "bot" | "routed" | "human" | "closed";
  needs_human: boolean | null;
  human_reason: string | null;
  taken_by: string | null;
  taken_at: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_message_direction: string | null;
  last_message_author: string | null;
  unread_count: number;
  window_expires_at: string | null;
  location_text: string | null;
  ai_summary: string | null;
  ai_state: unknown;
  ad_referral: unknown;
  identity_id: string;
  channel_id: string;
  created_at: string;
};

export type InboxIdentity = { id: string; display_name: string | null; address_book_name: string | null; external_id: string };
export type InboxChannel = { id: string; name: string; is_test: boolean; waba_id: string | null };
export type InboxQuickReply = { id: string; title: string; body: string; position: number };
export type InboxTemplate = { id: string; waba_id: string; name: string; language: string; category: string; body: string };

/** Cantidad de huecos {{1}}, {{2}}… de una plantilla (replica whatsapp-enviar/rules.ts). */
export function templateSlots(body: string): number {
  const nums = [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) : 0;
}

/** Vista previa: llena los huecos con lo escrito; los vacíos se quedan como {{n}}. */
export function renderTemplate(body: string, params: string[]): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (all, n) => (params[Number(n) - 1]?.trim() ? params[Number(n) - 1].trim() : all));
}

export type InboxMessage = {
  id: string;
  conversation_id: string;
  direction: "in" | "out";
  author: "customer" | "bot" | "user" | "agent_ai" | "business_app";
  msg_type: string;
  body: string | null;
  status: string | null;
  error: string | null;
  sent_by: string | null;
  client_ref: string | null;
  media_path: string | null;
  media_mime: string | null;
  media_filename: string | null;
  media_size: number | null;
  media_status: string | null;
  created_at: string;
};

export type InboxRequest = {
  id: string;
  conversation_id: string;
  kind: string;
  status: string;
  profile: string | null;
  summary: string | null;
  location_text: string | null;
  suggested_contact_id: string | null;
  assigned_contact_id: string | null;
  created_at: string;
};

export const CONVERSATION_FIELDS =
  "id, status, needs_human, human_reason, taken_by, taken_at, last_message_at, last_message_preview, last_message_direction, last_message_author, unread_count, window_expires_at, location_text, ai_summary, ai_state, ad_referral, identity_id, channel_id, created_at";
export const MESSAGE_FIELDS =
  "id, conversation_id, direction, author, msg_type, body, status, error, sent_by, client_ref, media_path, media_mime, media_filename, media_size, media_status, created_at";

// ---------------------------------------------------------------------------
// Presentación
// ---------------------------------------------------------------------------

/** Nombre a mostrar: el de la agenda del celular, el del perfil de WhatsApp o el teléfono. */
export function contactName(i: InboxIdentity | undefined | null, locale: Locale = "es"): string {
  if (!i) return locale === "en" ? "Contact" : "Contacto";
  return (i.address_book_name || i.display_name || formatPhone(i.external_id)).trim();
}

/** wa_id → +52 477 123 4567 (México) o +<dígitos>. */
export function formatPhone(waId: string): string {
  let d = waId.replace(/\D/g, "");
  if (d.startsWith("521") && d.length === 13) d = "52" + d.slice(3);
  if (d.startsWith("52") && d.length === 12) return `+52 ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  return d ? `+${d}` : "";
}

export type ConvState = { label: string; tone: "ok" | "warning" | "info" | "neutral" };

/** Motivo que deja el webhook cuando escribe alguien del equipo de MAYA (ADR-122). */
export const TEAM_REASON_PREFIX = "Escribió alguien del equipo de MAYA";

export function isTeamChat(c: Pick<InboxConversation, "human_reason">): boolean {
  return !!c.human_reason && c.human_reason.startsWith(TEAM_REASON_PREFIX);
}

/** La IA llevó esta conversación (tiene estado del asistente). */
export function hasAi(c: Pick<InboxConversation, "ai_state">): boolean {
  return !!c.ai_state && typeof c.ai_state === "object";
}

/** Quién atiende la conversación ahora (ADR-123). */
export function conversationState(c: InboxConversation, me: string, names: Record<string, string>, locale: Locale = "es"): ConvState {
  const en = locale === "en";
  if (c.status === "closed") return { label: en ? "Closed" : "Cerrada", tone: "neutral" };
  if (c.taken_by) {
    const other = names[c.taken_by] ?? (en ? "someone else" : "otra persona");
    return { label: c.taken_by === me ? (en ? "You're handling it" : "Atiendes tú") : en ? `${other} is handling it` : `Atiende ${other}`, tone: "ok" };
  }
  if (isTeamChat(c)) return { label: en ? "MAYA team" : "Equipo MAYA", tone: "info" };
  if (c.needs_human) return { label: en ? "Waiting for a person" : "Espera a una persona", tone: "warning" };
  if (c.status === "human") return { label: en ? "A person is handling it" : "Atiende una persona", tone: "ok" };
  if (c.status === "routed") return { label: en ? "Request registered" : "Solicitud registrada", tone: "neutral" };
  return hasAi(c) ? { label: en ? "AI is handling it" : "Atiende la IA", tone: "ok" } : { label: en ? "Bot menu" : "Menú del bot", tone: "neutral" };
}

export type InboxFilter = "esperan" | "sin_leer" | "ia" | "equipo" | "mios" | "todos";

export function matchesFilter(c: InboxConversation, f: InboxFilter, me: string): boolean {
  switch (f) {
    case "sin_leer": return c.unread_count > 0;
    case "esperan": return !!c.needs_human && !c.taken_by;
    case "ia": return !c.taken_by && !c.needs_human && (c.status === "bot" || c.status === "routed") && hasAi(c);
    case "equipo": return isTeamChat(c);
    case "mios": return c.taken_by === me;
    default: return true;
  }
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function matchesSearch(c: InboxConversation, identity: InboxIdentity | undefined, q: string): boolean {
  const t = norm(q.trim());
  if (!t) return true;
  const digits = q.replace(/\D/g, "");
  const hay = norm([contactName(identity), identity?.display_name ?? "", c.last_message_preview ?? "", c.location_text ?? ""].join(" "));
  return hay.includes(t) || (digits.length >= 4 && (identity?.external_id ?? "").includes(digits));
}

/** Orden de la lista: lo más reciente arriba. */
export function sortConversations(list: InboxConversation[]): InboxConversation[] {
  return [...list].sort((a, b) => (b.last_message_at ?? b.created_at).localeCompare(a.last_message_at ?? a.created_at));
}

/** Hora corta para la lista: hoy «10:42», esta semana «lun», antes «12 nov». */
export function shortTime(iso: string | null, now = new Date(), locale: Locale = "es"): string {
  if (!iso) return "";
  const intl = locale === "en" ? "en-US" : "es-MX";
  const d = new Date(iso);
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString(intl, { hour: "2-digit", minute: "2-digit" });
  const days = (now.getTime() - d.getTime()) / 86400_000;
  if (days < 1.5 && new Date(now.getTime() - 86400_000).toDateString() === d.toDateString()) return locale === "en" ? "Yesterday" : "Ayer";
  if (days < 7) return d.toLocaleDateString(intl, { weekday: "short" });
  return d.toLocaleDateString(intl, { day: "numeric", month: "short" });
}

/** Ventana de 24 h: abierta con el tiempo que queda, o cerrada. */
export function windowInfo(expiresAt: string | null, now = new Date(), locale: Locale = "es"): { open: boolean; label: string } {
  const en = locale === "en";
  const ms = expiresAt ? new Date(expiresAt).getTime() - now.getTime() : -1;
  if (ms <= 0)
    return {
      open: false,
      label: en
        ? "More than 24 h since the customer's last message: you can only write with an approved template."
        : "Pasaron más de 24 h desde el último mensaje del cliente: solo se le puede escribir con una plantilla aprobada.",
    };
  const h = Math.floor(ms / 3600_000);
  const m = Math.floor((ms % 3600_000) / 60_000);
  const left = `${h > 0 ? `${h} h ` : ""}${m} min`;
  return { open: true, label: en ? `Window open: you can write freely for ${left} more` : `Ventana abierta: puedes escribir libremente ${left} más` };
}

/** Versión corta para la cabecera del chat: «Ventana abierta · 21 h» o «Ventana cerrada». */
export function windowShort(expiresAt: string | null, now = new Date(), locale: Locale = "es"): { open: boolean; label: string } {
  const en = locale === "en";
  const ms = expiresAt ? new Date(expiresAt).getTime() - now.getTime() : -1;
  if (ms <= 0) return { open: false, label: en ? "Window closed" : "Ventana cerrada" };
  const h = Math.floor(ms / 3600_000);
  const left = h >= 1 ? `${h} h` : `${Math.max(1, Math.floor(ms / 60_000))} min`;
  return { open: true, label: en ? `Window open · ${left}` : `Ventana abierta · ${left}` };
}

export const AUTHOR_LABEL: Record<InboxMessage["author"], string> = {
  customer: "Cliente",
  bot: "Bot (menú)",
  agent_ai: "Asistente IA",
  user: "Tú",
  business_app: "Desde el celular",
};
export const AUTHOR_LABEL_EN: Record<InboxMessage["author"], string> = {
  customer: "Customer",
  bot: "Bot (menu)",
  agent_ai: "AI assistant",
  user: "You",
  business_app: "From the phone",
};

/** Texto del mensaje sin la etiqueta «[imagen]», «[documento]»… cuando el archivo ya se muestra. */
export function messageText(m: Pick<InboxMessage, "body" | "media_path" | "msg_type"> & { media_filename?: string | null }): string {
  const body = m.body ?? "";
  if (!["image", "video", "audio", "document", "sticker"].includes(m.msg_type)) return body;
  const text = body.replace(/^\[[^\]]+\]\s*/, "");
  // Un documento sin comentario trae su nombre como texto: ya se ve en la tarjeta del archivo.
  return m.media_filename && text.trim() === m.media_filename.trim() ? "" : text;
}

export const STATUS_LABEL: Record<string, string> = {
  sending: "Enviando…",
  sent: "Enviado",
  delivered: "Entregado",
  read: "Leído",
  failed: "No se envió",
};
export const STATUS_LABEL_EN: Record<string, string> = { sending: "Sending…", sent: "Sent", delivered: "Delivered", read: "Read", failed: "Not sent" };

/** Inserta o reemplaza por id; un mensaje real reemplaza al temporal con el mismo client_ref. */
export function upsertMessage(list: InboxMessage[], m: InboxMessage): InboxMessage[] {
  const next = list.filter((x) => x.id !== m.id && !(m.client_ref && x.client_ref === m.client_ref && x.id.startsWith("tmp-")));
  const at = next.findIndex((x) => x.created_at > m.created_at);
  if (at === -1) next.push(m);
  else next.splice(at, 0, m);
  return next;
}

// ---------------------------------------------------------------------------
// Archivos (mismos límites que WhatsApp; la función vuelve a revisar)
// ---------------------------------------------------------------------------
export type OutKind = "image" | "video" | "audio" | "document";
const MAX: Record<OutKind, number> = { image: 5, video: 16, audio: 16, document: 100 };

export function kindFor(mime: string): OutKind {
  const m = mime.split(";")[0].trim().toLowerCase();
  if (["image/jpeg", "image/png"].includes(m)) return "image";
  if (["video/mp4", "video/3gpp"].includes(m)) return "video";
  if (["audio/aac", "audio/amr", "audio/mpeg", "audio/mp4", "audio/ogg"].includes(m)) return "audio";
  return "document";
}

export function checkFile(mime: string, size: number, locale: Locale = "es"): string | null {
  const kind = kindFor(mime || "application/octet-stream");
  const en = locale === "en";
  if (size <= 0) return en ? "The file is empty." : "El archivo está vacío.";
  if (size > MAX[kind] * 1024 * 1024) {
    if (en) return `${{ image: "Photos", video: "Videos", audio: "Audio files", document: "Documents" }[kind]} can be at most ${MAX[kind]} MB on WhatsApp.`;
    const label = { image: "Las fotos", video: "Los videos", audio: "Los audios", document: "Los documentos" }[kind];
    return `${label} pueden pesar máximo ${MAX[kind]} MB en WhatsApp.`;
  }
  return null;
}

/** Nombre seguro para guardar el archivo (sin rutas ni caracteres raros). */
export function safeFileName(name: string): string {
  const clean = name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/\.{2,}/g, ".").replace(/^-+|-+$/g, "");
  return (clean || "archivo").slice(-80);
}

export function formatBytes(n: number | null): string {
  if (!n) return "";
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}import type { Locale } from "@/lib/i18n";

