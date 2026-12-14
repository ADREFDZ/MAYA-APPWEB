import { z } from "zod";

export const BOT_LIMITS = { body: 1024, buttonTitle: 20, listButton: 20 } as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const WEEK_DAYS = [
  { iso: "1", label: "Lunes" },
  { iso: "2", label: "Martes" },
  { iso: "3", label: "Miércoles" },
  { iso: "4", label: "Jueves" },
  { iso: "5", label: "Viernes" },
  { iso: "6", label: "Sábado" },
  { iso: "7", label: "Domingo" },
] as const;

/** Mensaje del bot editado desde la app. Los ids de los botones son fijos; solo cambian los títulos. */
export const botMessageSchema = z.object({
  key: z.string().min(1),
  body: z.string().trim().min(1, "Escribe el mensaje").max(BOT_LIMITS.body, `Máximo ${BOT_LIMITS.body} caracteres`),
  buttons: z
    .array(z.object({ id: z.string().min(1), title: z.string().trim().min(1, "Escribe el texto del botón").max(BOT_LIMITS.buttonTitle, `Máximo ${BOT_LIMITS.buttonTitle} caracteres`) }))
    .max(3)
    .nullable(),
  list_button: z.string().trim().min(1, "Escribe el texto del botón").max(BOT_LIMITS.listButton, `Máximo ${BOT_LIMITS.listButton} caracteres`).nullable(),
  is_active: z.boolean(),
});

export function botMessageFromFormData(fd: FormData, buttonIds: string[], hasListButton: boolean) {
  return botMessageSchema.safeParse({
    key: fd.get("key"),
    body: fd.get("body") ?? "",
    buttons: buttonIds.length ? buttonIds.map((id) => ({ id, title: fd.get(`button_${id}`) ?? "" })) : null,
    list_button: hasListButton ? (fd.get("list_button") ?? "") : null,
    is_active: fd.get("is_active") === "on",
  });
}

export const botSettingsSchema = z
  .object({
    hours_enabled: z.boolean(),
    pause_days: z.coerce.number().int().min(1, "Mínimo 1 día").max(60, "Máximo 60 días"),
    hours: z.record(z.string(), z.tuple([z.string().regex(TIME, "Hora inválida"), z.string().regex(TIME, "Hora inválida")])),
  })
  .superRefine((v, ctx) => {
    for (const [day, [from, to]] of Object.entries(v.hours)) {
      if (from >= to) ctx.addIssue({ code: "custom", path: ["hours", day], message: "La hora de cierre debe ser posterior a la de apertura" });
    }
    if (v.hours_enabled && Object.keys(v.hours).length === 0) {
      ctx.addIssue({ code: "custom", path: ["hours"], message: "Marca al menos un día abierto" });
    }
  });

export function botSettingsFromFormData(fd: FormData) {
  const hours: Record<string, [string, string]> = {};
  for (const d of WEEK_DAYS) {
    if (fd.get(`open_${d.iso}`) === "on") hours[d.iso] = [String(fd.get(`from_${d.iso}`) ?? ""), String(fd.get(`to_${d.iso}`) ?? "")];
  }
  return botSettingsSchema.safeParse({
    hours_enabled: fd.get("hours_enabled") === "on",
    pause_days: fd.get("pause_days") ?? "",
    hours,
  });
}

// ---------------------------------------------------------------------------
// Opciones del menú de bienvenida
// ---------------------------------------------------------------------------
export const MENU_ACTIONS = [
  { value: "ubicacion", label: "Preguntar ciudad y registrar prospecto para ventas", short: "Prospecto para ventas" },
  { value: "registro", label: "Registrar solicitud para un área (p. ej. Compras)", short: "Solicitud para un área" },
  { value: "mensaje", label: "Solo responder con un mensaje", short: "Mensaje" },
  { value: "chat", label: "Registrar y atender en este mismo chat", short: "En el chat" },
] as const;
export type MenuActionValue = (typeof MENU_ACTIONS)[number]["value"];
export const MAX_MENU_OPTIONS = 10;

/** Datos que el bot puede preguntar; las claves son las mismas que usa el asistente y el lead. */
export const QUESTION_FIELDS = [
  { key: "empresa", label: "Empresa" },
  { key: "ofrece", label: "Qué ofrece" },
  { key: "origen", label: "De dónde son" },
  { key: "necesidad", label: "Necesidad" },
  { key: "material", label: "Material" },
  { key: "nombre", label: "Nombre" },
  { key: "correo", label: "Correo" },
] as const;
export type QuestionKey = (typeof QUESTION_FIELDS)[number]["key"];
export const MAX_QUESTIONS = 3;
export type MenuQuestion = { key: QuestionKey; text: string };

const questionsSchema = z
  .array(
    z.object({
      key: z.enum(QUESTION_FIELDS.map((f) => f.key) as [QuestionKey, ...QuestionKey[]]),
      text: z.string().trim().min(1, "Escribe la pregunta").max(BOT_LIMITS.body, `Máximo ${BOT_LIMITS.body} caracteres`),
    }),
  )
  .max(MAX_QUESTIONS, `Máximo ${MAX_QUESTIONS} preguntas`)
  .refine((list) => new Set(list.map((q) => q.key)).size === list.length, "Cada dato se pregunta una sola vez");

function parseQuestions(raw: FormDataEntryValue | null): unknown {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export const botOptionSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().trim().min(1, "Escribe el texto de la opción").max(BOT_LIMITS.buttonTitle, `Máximo ${BOT_LIMITS.buttonTitle} caracteres`),
    description: z.string().trim().max(72, "Máximo 72 caracteres").transform((v) => (v === "" ? null : v)),
    action: z.enum(["ubicacion", "registro", "mensaje", "chat"]),
    reply: z.string().trim().min(1, "Escribe la respuesta").max(BOT_LIMITS.body, `Máximo ${BOT_LIMITS.body} caracteres`),
    routing_contact_id: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().uuid().nullable()),
    keywords: z
      .string()
      .transform((v) => [...new Set(v.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean))])
      .pipe(z.array(z.string().max(40, "Cada palabra: máximo 40 caracteres")).max(20, "Máximo 20 palabras clave")),
    is_active: z.boolean(),
    questions: questionsSchema,
  })
  .superRefine((v, ctx) => {
    if (v.action === "registro" && !v.routing_contact_id) {
      ctx.addIssue({ code: "custom", path: ["routing_contact_id"], message: "Elige el área que recibe la solicitud" });
    }
  });

export function botOptionFromFormData(fd: FormData) {
  return botOptionSchema.safeParse({
    id: fd.get("id"),
    title: fd.get("title") ?? "",
    description: fd.get("description") ?? "",
    action: fd.get("action"),
    reply: fd.get("reply") ?? "",
    routing_contact_id: fd.get("routing_contact_id") ?? "",
    keywords: fd.get("keywords") ?? "",
    is_active: fd.get("is_active") === "on",
    questions: parseQuestions(fd.get("questions")),
  });
}

export const newResponsableSchema = z.object({
  label: z.string().trim().min(2, "Escribe el área").max(60),
  contact_name: z.string().trim().min(2, "Escribe el nombre").max(80),
  whatsapp_e164: z.string(),
});
