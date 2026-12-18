// Reglas puras para enviar la respuesta de la IA (ADR-127).
/** Parte la respuesta en máximo dos mensajes por líneas en blanco y limpia espacios de más. */
export function splitReply(reply: string): string[] {
  const parts = reply
    .replace(/\r/g, "")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/[ \t]{2,}/g, " ").replace(/\n{2,}/g, "\n").trim())
    .filter(Boolean);
  if (parts.length <= 2) return parts.length ? parts : [reply.trim()];
  return [parts[0], parts.slice(1).join("\n")];
}
