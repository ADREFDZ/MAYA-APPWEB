/**
 * Validación del asistente de IA de WhatsApp (configuración, base de conocimiento y pruebas).
 * Se usa en las acciones del servidor; la seguridad real la ponen las políticas RLS.
 */
import { z } from "zod";

export const AI_LIMITS = { long: 4000, title: 120, content: 3000, list: 30, item: 160, examples: 30 } as const;

const FIELD_KEY = /^[a-z][a-z0-9_]{1,29}$/;
const DOMAIN = /^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/;

export const fieldDefSchema = z.object({
  key: z.string().regex(FIELD_KEY, "Clave: minúsculas, números y guion bajo"),
  label: z.string().trim().min(1, "Escribe el nombre del dato").max(60),
  required: z.boolean(),
  hint: z.string().trim().max(200).optional().transform((v) => v || undefined),
});

const longText = (label: string) => z.string().trim().min(1, `Escribe ${label}`).max(AI_LIMITS.long, `Máximo ${AI_LIMITS.long} caracteres`);

export const aiSettingsSchema = z
  .object({
    enabled: z.boolean(),
    assistant_name: z.string().trim().min(1, "Escribe un nombre").max(60),
    persona: longText("la personalidad"),
    goal: longText("el objetivo"),
    handoff_rules: longText("cuándo pasar a una persona"),
    forbidden: longText("lo que no debe hacer"),
    closing_instruction: longText("el cierre"),
    max_turns: z.coerce.number().int().min(4, "Mínimo 4").max(80, "Máximo 80"),
    required_fields: z.array(fieldDefSchema).min(1, "Agrega al menos un dato").max(12, "Máximo 12 datos"),
    // Datos de proveedor para Compras (ADR-080).
    supplier_fields: z.array(fieldDefSchema).min(1, "Agrega al menos un dato de proveedor").max(12, "Máximo 12 datos").optional(),
    // Seguridad y límites (ADR-047).
    test_only: z.boolean(),
    daily_budget_usd: z.coerce.number().min(0, "Mínimo 0").max(200, "Máximo 200 USD"),
    max_msgs_per_minute: z.coerce.number().int().min(1).max(30),
    burst_wait_seconds: z.coerce.number().int().min(3, "Mínimo 3 segundos").max(30, "Máximo 30 segundos").optional(),
    max_msgs_per_day: z.coerce.number().int().min(5).max(300),
    max_catalogs: z.coerce.number().int().min(0).max(5),
    max_strikes: z.coerce.number().int().min(1).max(10),
    allowed_domains: z.unknown().transform(toDomains).pipe(z.array(z.string().regex(DOMAIN, "Dominio inválido")).max(10, "Máximo 10 dominios")),
    allowed_phones: z.unknown().transform(toList).pipe(z.array(z.string().regex(/^\+[1-9]\d{7,14}$/, "Teléfono en formato +52…")).max(5, "Máximo 5 teléfonos")),
  })
  .superRefine((v, ctx) => {
    const keys = v.required_fields.map((f) => f.key);
    if (new Set(keys).size !== keys.length) ctx.addIssue({ code: "custom", path: ["required_fields"], message: "Hay claves repetidas" });
    if (!v.required_fields.some((f) => f.required)) ctx.addIssue({ code: "custom", path: ["required_fields"], message: "Marca al menos un dato como obligatorio" });
    if (v.supplier_fields) {
      const sk = v.supplier_fields.map((f) => f.key);
      if (new Set(sk).size !== sk.length) ctx.addIssue({ code: "custom", path: ["supplier_fields"], message: "Hay claves repetidas en los datos de proveedor" });
      if (!v.supplier_fields.some((f) => f.required)) ctx.addIssue({ code: "custom", path: ["supplier_fields"], message: "Marca al menos un dato de proveedor como obligatorio" });
    }
  });
export type AiSettingsInput = z.input<typeof aiSettingsSchema>;

/** «https://www.MayaStone.mx/x, otro.com» → ["mayastone.mx", "otro.com"]. */
export function toDomains(v: unknown): string[] {
  return toList(v).map((d) => d.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "")).filter(Boolean);
}

/** Convierte «a, b; c» o un arreglo en una lista limpia sin repetidos. */
export function toList(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n;,|]/) : [];
  const out: string[] = [];
  for (const item of raw) {
    const s = String(item).replace(/\s+/g, " ").trim().slice(0, AI_LIMITS.item);
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out.slice(0, AI_LIMITS.list);
}

export const KNOWLEDGE_CATEGORIES = [
  { value: "empresa", label: "Empresa" },
  { value: "materiales", label: "Materiales" },
  { value: "servicios", label: "Servicios" },
  { value: "compra", label: "Proceso de compra" },
  { value: "logistica", label: "Entregas y logística" },
  { value: "showroom", label: "Showroom y horarios" },
  { value: "politicas", label: "Políticas" },
  { value: "otros", label: "Otros" },
] as const;

export const knowledgeSchema = z.object({
  id: z.string().uuid().optional(),
  category: z.enum(KNOWLEDGE_CATEGORIES.map((c) => c.value) as [string, ...string[]], { message: "Elige una categoría" }),
  title: z.string().trim().min(1, "Escribe el tema").max(AI_LIMITS.title),
  content: z.string().trim().min(1, "Escribe la respuesta").max(AI_LIMITS.content, `Máximo ${AI_LIMITS.content} caracteres`),
  questions: z.unknown().transform(toList),
  keywords: z.unknown().transform(toList),
  is_active: z.boolean(),
});
export type KnowledgeInput = z.input<typeof knowledgeSchema>;

/** Si la respuesta aún dice PENDIENTE no se puede activar: el asistente la diría tal cual. */
export function knowledgeProblems(k: { content: string; is_active: boolean }): string | null {
  if (k.is_active && /PENDIENTE/i.test(k.content)) return "Completa la información marcada como PENDIENTE antes de activarla.";
  return null;
}

export const exampleSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1, "Escribe un nombre").max(AI_LIMITS.title),
  messages: z
    .array(z.object({ role: z.enum(["cliente", "asistente"]), text: z.string().trim().min(1, "Mensaje vacío").max(1000) }))
    .min(1, "Agrega al menos un mensaje")
    .max(AI_LIMITS.examples)
    .refine((m) => m.some((x) => x.role === "cliente"), "Debe haber al menos un mensaje del cliente"),
  expectations: z.object({
    debe_pasar_a_humano: z.boolean().optional(),
    debe_registrar: z.boolean().optional(),
    debe_registrar_proveedor: z.boolean().optional(),
    no_debe_decir: z.unknown().transform(toList).optional(),
    debe_decir: z.unknown().transform(toList).optional(),
  }),
  is_active: z.boolean(),
});
export type ExampleInput = z.input<typeof exampleSchema>;

/** Convierte un texto «Cliente: …\nAsistente: …» en mensajes (para escribir pruebas rápido). */
export function parseTranscript(text: string): { role: "cliente" | "asistente"; text: string }[] {
  const out: { role: "cliente" | "asistente"; text: string }[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(cliente|c|asistente|a|bot)\s*:\s*(.*)$/i);
    if (m) {
      const role = /^(cliente|c)$/i.test(m[1]) ? "cliente" : "asistente";
      out.push({ role, text: m[2].trim() });
    } else if (line.trim() && out.length) {
      out[out.length - 1].text += `\n${line.trim()}`;
    } else if (line.trim()) {
      out.push({ role: "cliente", text: line.trim() });
    }
  }
  return out.filter((m) => m.text);
}

export function formatTranscript(messages: { role: string; text: string }[]): string {
  return messages.map((m) => `${m.role === "cliente" ? "Cliente" : "Asistente"}: ${m.text}`).join("\n");
}
