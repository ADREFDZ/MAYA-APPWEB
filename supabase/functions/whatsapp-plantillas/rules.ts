/**
 * Reglas puras de las plantillas de WhatsApp (sin red ni base): validar, armar el JSON para Meta
 * y leer lo que Meta regresa. Se prueban con Vitest (rules.test.ts).
 */

export const CATEGORIES = ["UTILITY", "MARKETING"] as const;
export type Category = (typeof CATEGORIES)[number];
export const LANGUAGES = ["es_MX", "es", "en_US"] as const;
export const LIMITS = { name: 100, body: 1024, example: 200, button: 25, buttons: 3, variables: 10 } as const;

export type TemplateInput = {
  name: string;
  category: Category;
  language: string;
  body: string;
  examples: string[];
  buttons: string[];
};

export type Valid = { ok: true; value: TemplateInput } | { ok: false; error: string };

/** Números de las variables en el texto, en orden de aparición: «Hola {{1}}, {{2}}» → [1, 2]. */
export function variablesOf(body: string): number[] {
  return [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
}

/** «Hola Ana» → hola_ana (minúsculas, sin acentos, solo letras, números y _). */
export function slugName(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, LIMITS.name);
}

export function validateTemplate(raw: unknown): Valid {
  const r = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const name = str(r.name);
  const category = str(r.category) as Category;
  const language = str(r.language) || "es_MX";
  const body = str(r.body);
  const examples = Array.isArray(r.examples) ? r.examples.map(str) : [];
  const buttons = Array.isArray(r.buttons) ? r.buttons.map(str).filter(Boolean) : [];

  if (!/^[a-z0-9_]+$/.test(name) || name.length > LIMITS.name) return { ok: false, error: "El nombre solo admite minúsculas, números y guion bajo (p. ej. seguimiento_cotizacion)." };
  if (!CATEGORIES.includes(category)) return { ok: false, error: "Elige si es de servicio o de marketing." };
  if (!(LANGUAGES as readonly string[]).includes(language)) return { ok: false, error: "Idioma no válido." };
  if (!body) return { ok: false, error: "Escribe el texto del mensaje." };
  if (body.length > LIMITS.body) return { ok: false, error: `El texto admite máximo ${LIMITS.body} caracteres.` };

  const vars = variablesOf(body);
  const distinct = [...new Set(vars)].sort((a, b) => a - b);
  if (distinct.length > LIMITS.variables) return { ok: false, error: `Máximo ${LIMITS.variables} huecos.` };
  if (distinct.some((n, i) => n !== i + 1)) return { ok: false, error: "Los huecos van numerados en orden: {{1}}, {{2}}, {{3}}…" };
  if (/^\{\{\s*\d+\s*\}\}/.test(body) || /\{\{\s*\d+\s*\}\}[.!?]?$/.test(body)) {
    return { ok: false, error: "Meta no acepta que el mensaje empiece o termine con un hueco. Agrega texto antes o después." };
  }
  if (examples.length < distinct.length || examples.slice(0, distinct.length).some((e) => !e || e.length > LIMITS.example)) {
    return { ok: false, error: "Escribe un ejemplo para cada hueco (Meta lo pide para aprobarla)." };
  }
  if (buttons.length > LIMITS.buttons) return { ok: false, error: `Máximo ${LIMITS.buttons} botones.` };
  if (buttons.some((b) => b.length > LIMITS.button)) return { ok: false, error: `Cada botón admite máximo ${LIMITS.button} caracteres.` };
  if (new Set(buttons.map((b) => b.toLowerCase())).size !== buttons.length) return { ok: false, error: "Los botones no se pueden repetir." };

  return { ok: true, value: { name, category, language, body, examples: examples.slice(0, distinct.length), buttons } };
}

/** JSON para POST /{waba}/message_templates. */
export function metaPayload(t: TemplateInput) {
  const components: Record<string, unknown>[] = [
    { type: "BODY", text: t.body, ...(t.examples.length ? { example: { body_text: [t.examples] } } : {}) },
  ];
  if (t.buttons.length) components.push({ type: "BUTTONS", buttons: t.buttons.map((text) => ({ type: "QUICK_REPLY", text })) });
  return { name: t.name, language: t.language, category: t.category, parameter_format: "POSITIONAL", components };
}

// deno-lint-ignore no-explicit-any
type MetaTemplate = any;

/** Plantilla tal como la regresa Meta → columnas de whatsapp_templates. */
export function fromMeta(t: MetaTemplate) {
  const components: MetaTemplate[] = Array.isArray(t?.components) ? t.components : [];
  const bodyC = components.find((c) => String(c?.type).toUpperCase() === "BODY");
  const buttonsC = components.find((c) => String(c?.type).toUpperCase() === "BUTTONS");
  const examples = Array.isArray(bodyC?.example?.body_text?.[0]) ? bodyC.example.body_text[0].map(String) : [];
  const buttons = Array.isArray(buttonsC?.buttons)
    ? buttonsC.buttons.filter((b: MetaTemplate) => String(b?.type).toUpperCase() === "QUICK_REPLY").map((b: MetaTemplate) => String(b.text ?? ""))
    : [];
  const reason = t?.rejected_reason && t.rejected_reason !== "NONE" ? String(t.rejected_reason) : null;
  return {
    meta_id: t?.id ? String(t.id) : null,
    name: String(t?.name ?? ""),
    language: String(t?.language ?? "es_MX"),
    category: String(t?.category ?? "UTILITY").toUpperCase(),
    status: String(t?.status ?? "PENDING").toUpperCase(),
    body: String(bodyC?.text ?? "").slice(0, LIMITS.body),
    examples,
    buttons,
    rejected_reason: reason,
  };
}
