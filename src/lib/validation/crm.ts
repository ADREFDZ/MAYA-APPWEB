import { z } from "zod";
import { E164_REGEX, normalizePhone } from "./accounts";
import { fieldsFor, stagesFor, type CrmKind, type FieldDef } from "@/lib/crm/config";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[a-z0-9_]{2,40}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type ParsedValue = { ok: true; value: string | number | boolean | null } | { ok: false; error: string };

/**
 * Convierte el texto que escribió la persona al valor que se guarda en la base.
 * Solo se aceptan los campos definidos en la configuración del CRM (lista blanca).
 */
export function parseFieldValue(kind: CrmKind, key: string, raw: unknown): ParsedValue {
  const field: FieldDef | undefined = fieldsFor(kind).find((f) => f.key === key);
  if (!field && key !== "name") return { ok: false, error: "Campo no editable." };
  const text = typeof raw === "string" ? raw.trim() : raw;

  if (key === "name") {
    const s = String(text ?? "");
    if (s.length < 2 || s.length > 200) return { ok: false, error: "Escribe entre 2 y 200 caracteres." };
    return { ok: true, value: s };
  }

  if (field!.readonly) return { ok: false, error: "Este dato se llena solo." };
  const empty = text === "" || text === null || text === undefined;
  switch (field!.type) {
    case "text":
      if (empty) return key === "location" ? { ok: true, value: "" } : { ok: true, value: null };
      if (String(text).length > 200) return { ok: false, error: "Máximo 200 caracteres." };
      if (field!.pattern && !field!.pattern.regex.test(String(text))) return { ok: false, error: `${field!.label}: ${field!.pattern.message}` };
      return { ok: true, value: String(text) };
    case "longtext":
      if (String(text ?? "").length > 4000) return { ok: false, error: "Máximo 4000 caracteres." };
      return { ok: true, value: String(text ?? "") };
    case "phone": {
      if (empty) return { ok: true, value: null };
      const p = normalizePhone(String(text));
      return E164_REGEX.test(p) ? { ok: true, value: p } : { ok: false, error: "Teléfono inválido; usa 10 dígitos o +52…" };
    }
    case "email":
      if (empty) return { ok: true, value: null };
      return z.email().safeParse(String(text).toLowerCase()).success
        ? { ok: true, value: String(text).toLowerCase() }
        : { ok: false, error: "Correo inválido." };
    case "date":
      if (empty) return { ok: true, value: null };
      return DATE.test(String(text)) && !Number.isNaN(Date.parse(String(text)))
        ? { ok: true, value: String(text) }
        : { ok: false, error: "Fecha inválida." };
    case "money": {
      if (empty) return { ok: true, value: null };
      const n = Number(String(text).replace(/[$,\s]/g, ""));
      if (!Number.isFinite(n) || n < 0 || n > 999_999_999_999) return { ok: false, error: "Monto inválido." };
      return { ok: true, value: Math.round(n * 100) / 100 };
    }
    case "bool":
      return { ok: true, value: text === true || text === "true" || text === "on" };
    case "option":
      if (empty) return key === "origin" ? { ok: false, error: "Elige el origen." } : { ok: true, value: null };
      return CODE.test(String(text)) ? { ok: true, value: String(text) } : { ok: false, error: "Opción inválida." };
    case "owner":
      if (empty) return { ok: true, value: null };
      return UUID.test(String(text)) ? { ok: true, value: String(text) } : { ok: false, error: "Vendedor inválido." };
    default:
      // Los demás tipos solo existen en columnas propias (se validan con parseCustomValue).
      return { ok: false, error: "Campo no editable." };
  }
}

export function isStage(kind: CrmKind, stage: string): boolean {
  return stagesFor(kind).some((s) => s.code === stage);
}

export const newRecordSchema = z.object({
  kind: z.enum(["lead", "deal"]),
  name: z.string().trim().min(2, "Escribe al menos 2 caracteres").max(200),
  stage: z.string().regex(CODE),
  owner_id: z.string().regex(UUID).nullable(),
  origin: z.string().regex(CODE).optional(),
});

export const activitySchema = z.object({
  kind: z.enum(["lead", "deal"]),
  id: z.string().regex(UUID),
  type: z.enum(["intento", "respuesta", "nota"]),
  channel: z.enum(["whatsapp", "llamada", "correo", "visita", "otro"]).nullable(),
  content: z.string().trim().max(2000),
});

export const optionSchema = z.object({
  list: z.enum(["origen", "tipo_cliente", "motivo_no_calificado", "linea_negocio", "pronostico", "motivo_perdida", "negocio", "tipo_proyecto", "anticipo", "rol_contacto"]),
  label: z.string().trim().min(1, "Escribe el nombre").max(60),
});

/** Código estable a partir del nombre visible («Walk In» → walk_in). */
export function codeFromLabel(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\+/g, " ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40)
    .padEnd(2, "x");
}
