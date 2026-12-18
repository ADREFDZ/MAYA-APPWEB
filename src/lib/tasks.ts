/**
 * Mis pendientes (ADR-119): tipos y reglas puras compartidas por la barra superior, la pantalla y la tarjeta
 * de cada documento. Junta los pendientes del ERP (tabla tasks) con las actividades de la Agenda del CRM.
 */

export type TaskDocType = "oc" | "sipl" | "pedido" | "cliente" | "proveedor";
export const TASK_DOC_TYPES: TaskDocType[] = ["oc", "sipl", "pedido", "cliente", "proveedor"];
export type TaskKind = "tarea" | "llamada" | "visita";
export const TASK_KINDS: TaskKind[] = ["tarea", "llamada", "visita"];
/** «pago» lo crea un pago programado (ADR-120): se cierra al registrar el pago, no a mano. */
export const isPaymentTask = (p: { kind: string }) => p.kind === "pago";
export const TASK_KIND_LABEL: Record<string, string> = {
  tarea: "Tarea",
  pago: "Pago",
  llamada: "Llamada",
  visita: "Visita",
  whatsapp: "WhatsApp",
  reunion: "Reunión",
  correo: "Correo",
};

const DOC_PATH: Record<TaskDocType, string> = {
  oc: "/erp/purchases/ordenes/",
  sipl: "/erp/purchases/sipl/",
  pedido: "/erp/sales/pedidos/",
  cliente: "/erp/lists/clientes/",
  proveedor: "/erp/purchases/proveedores/",
};

/** Ruta del documento con el pendiente abierto (la misma que arma la base en los avisos). */
export function taskHref(type: TaskDocType, docId: string, taskId: string): string {
  return `${DOC_PATH[type]}${docId}?pendiente=${taskId}`;
}

export type PendingStatus = "abierta" | "hecha" | "cancelada";

/** Un pendiente en cualquier lista: del ERP («task») o de la Agenda del CRM («crm»). */
export type PendingItem = {
  id: string;
  source: "task" | "crm";
  kind: string;
  title: string;
  notes: string | null;
  due_date: string;
  due_time: string | null;
  status: PendingStatus;
  doc_label: string;
  href: string;
  assignee_id: string | null;
  created_by: string | null;
  followers: string[];
  done_at: string | null;
  done_note: string | null;
};

export type Bucket = "vencido" | "hoy" | "semana" | "despues";

/** Fecha de hoy en León (YYYY-MM-DD). */
export const todayMx = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });

const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

export function bucketOf(due: string, today: string): Bucket {
  if (due < today) return "vencido";
  if (due === today) return "hoy";
  if (due <= addDays(today, 7)) return "semana";
  return "despues";
}

/** Días de diferencia (positivo: faltan; negativo: vencido hace). */
export function daysFrom(due: string, today: string): number {
  return Math.round((new Date(`${due}T12:00:00Z`).getTime() - new Date(`${today}T12:00:00Z`).getTime()) / 86_400_000);
}

/** Lo más urgente primero: vencidos, luego por fecha y hora. */
export function sortPending(a: PendingItem, b: PendingItem): number {
  return a.due_date.localeCompare(b.due_date) || (a.due_time ?? "99").localeCompare(b.due_time ?? "99") || a.title.localeCompare(b.title);
}

export type PendingView = "mios" | "creados" | "sigo" | "hechos" | "todos";

/** En qué pestañas aparece un pendiente para una persona. */
export function inView(p: PendingItem, view: PendingView, userId: string): boolean {
  const open = p.status === "abierta";
  switch (view) {
    case "mios":
      return open && p.assignee_id === userId;
    case "creados":
      return open && p.created_by === userId && p.assignee_id !== userId;
    case "sigo":
      return open && p.followers.includes(userId) && p.assignee_id !== userId;
    case "hechos":
      return p.status === "hecha";
    case "todos":
      return open;
  }
}
