// Archivos que mandan los clientes (Bandeja de WhatsApp · Parte 2).
// Meta solo conserva el archivo unos 30 días: se descarga y se guarda en el bucket privado
// `whatsapp-media` (inbound/<conversación>/<mensaje>.<ext>). Nunca bloquea el guardado del mensaje.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export const MEDIA_TYPES = ["image", "document", "audio", "video", "sticker"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");

const EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "video/mp4": "mp4", "video/3gpp": "3gp",
  "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/amr": "amr",
  "application/pdf": "pdf", "text/plain": "txt",
  "application/msword": "doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt", "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};

/** Extensión segura para guardar el archivo (por tipo; si no se conoce, del nombre; si no, «bin»). */
export function extensionFor(mime: string, filename?: string | null): string {
  const base = mime.split(";")[0].trim().toLowerCase();
  if (EXT[base]) return EXT[base];
  const fromName = (filename ?? "").toLowerCase().match(/\.([a-z0-9]{1,5})$/)?.[1];
  return fromName ?? "bin";
}

/** Columnas de archivo para el mensaje entrante (vacío si no trae archivo). */
export function inboundMediaFields(m: Json): Record<string, unknown> {
  const type = str(m.type);
  if (!(MEDIA_TYPES as readonly string[]).includes(type)) return {};
  const media = obj(m[type]);
  const id = str(media.id);
  if (!id) return {};
  return {
    media_id: id,
    media_mime: str(media.mime_type) || null,
    media_filename: str(media.filename) || null,
    media_sha256: str(media.sha256) || null,
    media_status: "pending",
  };
}

/** Texto legible para la Bandeja de mensajes que no son texto (ubicación, contactos, reacciones, archivos). */
export function describeRich(m: Json): string | null {
  const type = str(m.type);
  if (type === "location") {
    const l = obj(m.location);
    const name = [str(l.name), str(l.address)].filter(Boolean).join(" · ");
    const coords = l.latitude !== undefined ? `${l.latitude}, ${l.longitude}` : "";
    return `[ubicación] ${name || coords}`.trim();
  }
  if (type === "contacts") {
    const list = Array.isArray(m.contacts) ? (m.contacts as Json[]) : [];
    const names = list.map((c) => {
      const n = obj(c.name);
      const phones = Array.isArray(c.phones) ? (c.phones as Json[]).map((p) => str(p.phone)).filter(Boolean) : [];
      return [str(n.formatted_name), phones[0]].filter(Boolean).join(" ");
    });
    return `[contacto] ${names.join("; ")}`.trim();
  }
  if (type === "reaction") {
    const r = obj(m.reaction);
    return str(r.emoji) ? `[reacción] ${str(r.emoji)}` : "[reacción quitada]";
  }
  const label: Record<string, string> = { image: "imagen", document: "documento", audio: "audio", video: "video", sticker: "sticker" };
  if (label[type]) {
    const media = obj(m[type]);
    const extra = str(media.caption) || str(media.filename);
    return extra ? `[${label[type]}] ${extra.slice(0, 1000)}` : `[${label[type]}]`;
  }
  return null;
}

/** Descarga el archivo de Meta y lo guarda en el bucket; actualiza el mensaje. Nunca lanza error. */
export async function downloadInboundMedia(
  db: SupabaseClient,
  opts: { graphBase: string; token: string; messageRowId: string; conversationId: string; mediaId: string; mime: string | null; filename: string | null },
): Promise<void> {
  try {
    const metaRes = await fetch(`${opts.graphBase}/${opts.mediaId}`, { headers: { Authorization: `Bearer ${opts.token}` } });
    const meta = await metaRes.json().catch(() => ({}));
    const url = str(meta?.url);
    if (!metaRes.ok || !url) throw new Error(`Meta no dio la dirección del archivo: ${JSON.stringify(meta?.error ?? meta).slice(0, 200)}`);
    const fileRes = await fetch(url, { headers: { Authorization: `Bearer ${opts.token}` } });
    if (!fileRes.ok) throw new Error(`Descarga ${fileRes.status}`);
    const bytes = new Uint8Array(await fileRes.arrayBuffer());
    const mime = str(meta?.mime_type) || opts.mime || fileRes.headers.get("content-type") || "application/octet-stream";
    const path = `inbound/${opts.conversationId}/${opts.messageRowId}.${extensionFor(mime, opts.filename)}`;
    const up = await db.storage.from("whatsapp-media").upload(path, bytes, { contentType: mime, upsert: true });
    if (up.error) throw up.error;
    await db.from("messages").update({ media_path: path, media_mime: mime, media_size: bytes.byteLength, media_status: "stored" }).eq("id", opts.messageRowId);
  } catch (e) {
    console.error("whatsapp-webhook: no se pudo guardar el archivo", opts.mediaId, e);
    await db.from("messages").update({ media_status: "failed", error: String(e).slice(0, 300) }).eq("id", opts.messageRowId);
  }
}
