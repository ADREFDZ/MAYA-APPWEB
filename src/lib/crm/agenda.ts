/** Agenda del CRM (tipo Pipedrive): tipos de actividad y agrupación por fecha. Funciones puras. */

export const TASK_KINDS = [
  { code: "llamada", label: "Llamada", color: "#2F6FB2" },
  { code: "whatsapp", label: "WhatsApp", color: "#2E9E6A" },
  { code: "reunion", label: "Reunión", color: "#7A4FB0" },
  { code: "visita", label: "Visita", color: "#C26A2E" },
  { code: "correo", label: "Correo", color: "#3A8C8C" },
  { code: "tarea", label: "Tarea", color: "#7E7C77" },
] as const;
export type TaskKind = (typeof TASK_KINDS)[number]["code"];
export const isTaskKind = (v: unknown): v is TaskKind => TASK_KINDS.some((k) => k.code === v);
export const taskKind = (code: string) => TASK_KINDS.find((k) => k.code === code) ?? TASK_KINDS[5];

export type AgendaItem = {
  /** id de la actividad, o `fu:<kind>:<id>` si solo hay fecha de seguimiento sin actividad agendada. */
  id: string;
  source: "task" | "followup";
  kind: TaskKind | "seguimiento";
  title: string;
  due_date: string;
  due_time: string | null;
  notes: string | null;
  owner_id: string | null;
  done_at: string | null;
  record: { kind: "lead" | "deal"; id: string; name: string; stage: string };
  /** Documento del ERP al que se refiere (Paso 6): «Pedido 9006», «Cotización 9011-1». */
  doc?: TaskDoc | null;
  /** La creó el sistema (anticipo, cotización por vencer) y se quita sola cuando ya no aplica. */
  auto?: boolean;
};

export type DocType = "cotizacion" | "pedido" | "remision";
export type TaskDoc = { type: DocType; id: string; label: string };

/** Documento ligado a una actividad, desde las columnas de crm_tasks. */
export function taskDoc(refType: unknown, refId: unknown, refLabel: unknown): TaskDoc | null {
  if (typeof refId !== "string" || !refId) return null;
  if (refType !== "cotizacion" && refType !== "pedido" && refType !== "remision") return null;
  return { type: refType, id: refId, label: typeof refLabel === "string" && refLabel ? refLabel : refType === "pedido" ? "Pedido" : refType === "cotizacion" ? "Cotización" : "Remisión" };
}

/** Atajos para agendar desde un documento, según su estado (un clic llena tipo y texto). */
export type TaskSuggestion = { kind: TaskKind; title: string };
export function docSuggestions(type: DocType, status: string, label: string): TaskSuggestion[] {
  if (type === "cotizacion") {
    if (status === "enviada")
      return [
        { kind: "llamada", title: `Dar seguimiento a la ${label}` },
        { kind: "whatsapp", title: `Confirmar que recibió la ${label}` },
        { kind: "reunion", title: `Revisar la ${label} con el cliente` },
      ];
    return [
      { kind: "tarea", title: `Terminar y enviar la ${label}` },
      { kind: "llamada", title: `Confirmar medidas y material para la ${label}` },
    ];
  }
  if (type === "pedido") {
    if (status === "por_confirmar")
      return [
        { kind: "llamada", title: `Llamar para el anticipo del ${label}` },
        { kind: "whatsapp", title: `Enviar datos bancarios para el ${label}` },
        { kind: "correo", title: `Mandar el ${label} para firma` },
      ];
    if (status === "confirmado")
      return [
        { kind: "llamada", title: `Confirmar fecha de entrega del ${label}` },
        { kind: "llamada", title: `Cobrar el saldo del ${label}` },
        { kind: "visita", title: `Visita de obra · ${label}` },
      ];
    return [{ kind: "llamada", title: `Dar seguimiento al ${label}` }];
  }
  return [{ kind: "llamada", title: `Coordinar la entrega · ${label}` }];
}

export type Bucket = "vencidas" | "hoy" | "manana" | "semana" | "despues";
export const BUCKETS: { key: Bucket; label: string }[] = [
  { key: "vencidas", label: "Vencidas" },
  { key: "hoy", label: "Hoy" },
  { key: "manana", label: "Mañana" },
  { key: "semana", label: "Próximos 7 días" },
  { key: "despues", label: "Más adelante" },
];

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Siguiente día hábil (lunes a viernes) a `n` días hábiles. */
export function addBusinessDays(iso: string, n: number): string {
  let d = iso;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d;
}

export function nextMonday(iso: string): string {
  const wd = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return addDays(iso, wd === 1 ? 7 : (8 - wd) % 7 || 7);
}

export function bucketOf(due: string, today: string): Bucket {
  if (due < today) return "vencidas";
  if (due === today) return "hoy";
  if (due === addDays(today, 1)) return "manana";
  if (due <= addDays(today, 7)) return "semana";
  return "despues";
}

export function sortAgenda(a: AgendaItem, b: AgendaItem): number {
  return a.due_date.localeCompare(b.due_date) || (a.due_time ?? "99").localeCompare(b.due_time ?? "99") || a.title.localeCompare(b.title);
}

/** Lunes de la semana de `iso`. */
export function weekStart(iso: string): string {
  const wd = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return addDays(iso, wd === 0 ? -6 : 1 - wd);
}

export function relativeDue(due: string, today: string): string {
  if (due === today) return "Hoy";
  if (due === addDays(today, 1)) return "Mañana";
  if (due === addDays(today, -1)) return "Ayer";
  const days = Math.round((Date.parse(`${due}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  if (days < 0) return `Hace ${-days} días`;
  const d = new Date(`${due}T12:00:00Z`);
  return new Intl.DateTimeFormat("es-MX", { weekday: days < 7 ? "long" : undefined, day: "numeric", month: "short", timeZone: "UTC" }).format(d);
}

/** «09:30» → 570 */
export function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Calendario: carriles para actividades con hora que se enciman (cada una ocupa ~45 min).
 * Devuelve, por id, su carril y cuántos carriles tiene su grupo. Espera la lista ordenada por hora.
 */
export function calendarLanes(timed: { id: string; due_time: string | null }[], length = 45): Map<string, { index: number; count: number }> {
  const out = new Map<string, { index: number; count: number }>();
  let cluster: { id: string; end: number; lane: number }[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const count = Math.max(1, ...cluster.map((c) => c.lane + 1));
    for (const c of cluster) out.set(c.id, { index: c.lane, count });
    cluster = [];
  };
  for (const i of timed) {
    if (!i.due_time) continue;
    const s = timeToMinutes(i.due_time);
    const e = s + length;
    if (s >= clusterEnd) {
      flush();
      clusterEnd = e;
    } else clusterEnd = Math.max(clusterEnd, e);
    const used = new Set(cluster.filter((c) => c.end > s).map((c) => c.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    cluster.push({ id: i.id, end: e, lane });
  }
  flush();
  return out;
}
