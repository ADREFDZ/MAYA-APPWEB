/** Plantillas de WhatsApp: tipos y textos compartidos entre servidor y pantalla. */
export type TemplateRow = {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  body: string;
  examples: string[];
  buttons: string[];
  rejected_reason: string | null;
  created_at: string;
  updated_at: string;
};
export const TEMPLATE_SELECT = "id, name, language, category, status, body, examples, buttons, rejected_reason, created_at, updated_at";

export const STATUS_LABEL: Record<string, { label: string; tone: "ok" | "info" | "danger" | "warning" | "neutral" }> = {
  APPROVED: { label: "Aprobada", tone: "ok" },
  PENDING: { label: "En revisión", tone: "info" },
  IN_APPEAL: { label: "En revisión", tone: "info" },
  REJECTED: { label: "Rechazada", tone: "danger" },
  PAUSED: { label: "Pausada", tone: "warning" },
  DISABLED: { label: "Desactivada", tone: "neutral" },
};
export const CATEGORY_LABEL: Record<string, string> = { UTILITY: "Servicio", MARKETING: "Marketing", AUTHENTICATION: "Verificación" };
export const LANGUAGE_LABEL: Record<string, string> = { es_MX: "Español (México)", es: "Español", en_US: "Inglés (EE. UU.)" };

/** Igual que en la Edge Function: «Seguimiento Cotización» → seguimiento_cotizacion. */
export function slugName(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 100);
}

/** Cuántos huecos distintos tiene el texto ({{1}}, {{2}}…). */
export function variableCount(body: string): number {
  const nums = [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) : 0;
}

/** Texto con los ejemplos en lugar de los huecos (vista previa). */
export function fillExamples(body: string, examples: string[]): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (all, n: string) => examples[Number(n) - 1] || all);
}
