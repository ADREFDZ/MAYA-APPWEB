// Reglas puras de envío de la Bandeja (sin red ni base): se prueban con Vitest.

export type OutKind = "image" | "video" | "audio" | "document";

/** Límites de WhatsApp Cloud API por tipo (bytes). */
export const MAX_BYTES: Record<OutKind, number> = {
  image: 5 * 1024 * 1024,
  video: 16 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  document: 100 * 1024 * 1024,
};

const IMAGE = ["image/jpeg", "image/png"];
const VIDEO = ["video/mp4", "video/3gpp"];
const AUDIO = ["audio/aac", "audio/amr", "audio/mpeg", "audio/mp4", "audio/ogg"];

/** Cómo se manda un archivo según su tipo. Otras imágenes (webp, heic…) o videos se mandan como documento. */
export function kindFor(mime: string): OutKind {
  const m = mime.split(";")[0].trim().toLowerCase();
  if (IMAGE.includes(m)) return "image";
  if (VIDEO.includes(m)) return "video";
  if (AUDIO.includes(m)) return "audio";
  return "document";
}

/** Error legible si el archivo no se puede mandar; null si está bien. */
export function checkFile(mime: string, size: number): string | null {
  const kind = kindFor(mime);
  if (size <= 0) return "El archivo está vacío.";
  if (size > MAX_BYTES[kind]) {
    const mb = Math.round(MAX_BYTES[kind] / 1024 / 1024);
    const label = { image: "Las fotos", video: "Los videos", audio: "Los audios", document: "Los documentos" }[kind];
    return `${label} pueden pesar máximo ${mb} MB en WhatsApp.`;
  }
  return null;
}

/** Meta entrega wa_id de México como 521XXXXXXXXXX; se envía como 52XXXXXXXXXX. */
export function toRecipient(waId: string): string {
  const d = waId.replace(/\D/g, "");
  if (d.startsWith("521") && d.length === 13) return "52" + d.slice(3);
  return d;
}

/** ¿Sigue abierta la ventana de 24 h para escribir libremente? */
export function windowOpen(windowExpiresAt: string | null, now = new Date()): boolean {
  return !!windowExpiresAt && new Date(windowExpiresAt).getTime() > now.getTime();
}

/** Texto: WhatsApp admite hasta 4096 caracteres; el pie de foto, 1024. */
export const MAX_TEXT = 4096;
export const MAX_CAPTION = 1024;
