/**
 * Tipos de aviso que administración configura (correo y sonido). La campanita recibe siempre todos.
 * `eventOf` traduce un aviso de la campanita a su tipo (el pedido cancelado viaja como alerta del CRM).
 */
export type NotificationEvent = "solicitud_area" | "pedido_cancelado" | "lead_asignado" | "whatsapp_persona" | "crm_alerta" | "sistema";
export type SoundKey = "suave" | "importante" | "discreto" | "ninguno";
export const SOUNDS: SoundKey[] = ["suave", "importante", "discreto", "ninguno"];
export const SOUND_LABEL: Record<SoundKey, string> = { suave: "Suave", importante: "Importante", discreto: "Discreto", ninguno: "Sin sonido" };

/** `email`: «ahora» se puede prender; «importar»/«publicar» se habilita más adelante; null = solo campanita. */
export const EVENTS: { key: NotificationEvent; label: string; description: string; email: "ahora" | "importar" | "publicar" | null }[] = [
  { key: "solicitud_area", label: "Solicitudes de proveedores", description: "Un proveedor escribió por WhatsApp (le llega a Compras).", email: "ahora" },
  { key: "pedido_cancelado", label: "Pedido cancelado", description: "Al vendedor del pedido y a gerencia.", email: "ahora" },
  { key: "lead_asignado", label: "Nuevo lead asignado", description: "Al vendedor; tiene 48 horas para contactarlo.", email: "importar" },
  { key: "whatsapp_persona", label: "WhatsApp: cliente pide una persona", description: "O el asistente no sabe qué responder.", email: "publicar" },
  { key: "crm_alerta", label: "Alertas y recordatorios del CRM", description: "Seguimientos, Agenda, cotizaciones sin enviar.", email: null },
  { key: "sistema", label: "Avisos del ERP", description: "Placas por vencer, apartados, recepciones.", email: null },
];

export type NotificationSettings = Record<string, { email_enabled: boolean; sound: SoundKey }>;

export function eventOf(n: { kind: string; title: string }): string {
  if (n.kind === "crm_alerta" && /^Pedido .+ cancelado$/.test(n.title)) return "pedido_cancelado";
  return n.kind;
}
