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
};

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
