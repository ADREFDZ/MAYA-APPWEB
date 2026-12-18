/**
 * Tipos de aviso que administración configura (correo y sonido). La campanita recibe siempre todos.
 * `eventOf` traduce un aviso de la campanita a su tipo (el pedido cancelado viaja como alerta del CRM).
 */
export type NotificationEvent = "solicitud_area" | "pedido_cancelado" | "lead_asignado" | "whatsapp_persona" | "crm_alerta" | "sistema" | "pendiente";
export type SoundKey = "suave" | "importante" | "discreto" | "ninguno";
export const SOUNDS: SoundKey[] = ["suave", "importante", "discreto", "ninguno"];
export const SOUND_LABEL: Record<SoundKey, string> = { suave: "Suave", importante: "Importante", discreto: "Discreto", ninguno: "Sin sonido" };

/**
 * `email`: true = se puede mandar por correo (administración lo prende); `hint` = cuándo conviene prenderlo.
 * `fixed`: a quién le llega siempre (no se puede quitar); `recipients`: si administración puede agregar «También avisar a».
 */
export const EVENTS: {
  key: NotificationEvent;
  label: string;
  description: string;
  email: boolean;
  hint?: string;
  fixed?: { label: string; description: string };
  recipients: boolean;
}[] = [
  {
    key: "solicitud_area",
    label: "Solicitudes de proveedores",
    description: "Un proveedor escribió por WhatsApp.",
    email: true,
    fixed: { label: "Responsable del área", description: "Quien tiene asignada el área en WhatsApp → Responsables (Compras para proveedores)." },
    recipients: true,
  },
  {
    key: "pedido_cancelado",
    label: "Pedido cancelado",
    description: "Cuando se cancela un pedido.",
    email: true,
    fixed: { label: "Vendedor del pedido", description: "Es quien tiene que decidir si el deal se pierde o se renegocia. No se puede quitar." },
    recipients: true,
  },
  {
    key: "lead_asignado",
    label: "Nuevo lead asignado",
    description: "Tiene 48 horas para contactarlo.",
    email: true,
    hint: "Prender después de importar Monday",
    fixed: { label: "Vendedor asignado", description: "A quien se le asigna el lead (por región, sitio web o a mano)." },
    recipients: true,
  },
  {
    key: "whatsapp_persona",
    label: "WhatsApp: cliente pide una persona",
    description: "Nadie lo toma en 10 min o el asistente no sabe qué responder.",
    email: true,
    hint: "Prender al publicar la app",
    recipients: true,
  },
  {
    key: "pendiente",
    label: "Pendientes asignados",
    description: "Alguien te asignó un pendiente, lo hizo o vence hoy.",
    email: true,
    fixed: { label: "Responsable del pendiente", description: "A quien se le asigna (y sus seguidores). Al marcarlo hecho, le llega a quien lo asignó." },
    recipients: false,
  },
  { key: "crm_alerta", label: "Alertas y recordatorios del CRM", description: "Seguimientos, Agenda, cotizaciones sin enviar.", email: false, recipients: false },
  { key: "sistema", label: "Avisos del ERP", description: "Placas por vencer, apartados, recepciones.", email: false, recipients: false },
];

export type NotificationSettings = Record<string, { email_enabled: boolean; sound: SoundKey }>;

export function eventOf(n: { kind: string; title: string }): string {
  if (n.kind === "crm_alerta" && /^Pedido .+ cancelado$/.test(n.title)) return "pedido_cancelado";
  return n.kind;
}
