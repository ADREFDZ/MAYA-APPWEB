import { z } from "zod";

/** RFC mexicano: 3 letras (moral) o 4 (física) + fecha AAMMDD + homoclave. Se normaliza a mayúsculas sin guiones ni espacios. */
export const RFC_REGEX = /^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/;
export const E164_REGEX = /^\+[1-9][0-9]{7,14}$/;

export function normalizeRfc(value: string): string {
  return value.toUpperCase().replace(/[\s-]/g, "");
}

/** Convierte un teléfono escrito a mano a E.164. Números de 10 dígitos se asumen de México (+52). */
export function normalizePhone(value: string): string {
  const trimmed = value.trim();
  if (trimmed === "") return "";
  const digits = trimmed.replace(/[^\d]/g, "");
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.length === 10) return `+52${digits}`;
  return `+${digits}`;
}

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

export const accountInputSchema = z
  .object({
    legal_name: z.string().trim().min(2, "Escribe la razón social o el nombre"),
    trade_name: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
    kind: z.enum(["empresa", "persona"]),
    account_type_id: z.preprocess(emptyToUndefined, z.string().uuid().optional()),
    rfc: z.preprocess(
      (v) => (typeof v === "string" ? normalizeRfc(v) || undefined : v),
      z.string().regex(RFC_REGEX, "RFC con formato inválido").optional(),
    ),
    email: z.preprocess(emptyToUndefined, z.string().trim().toLowerCase().email("Correo inválido").optional()),
    phone_e164: z.preprocess(
      (v) => (typeof v === "string" ? normalizePhone(v) || undefined : v),
      z.string().regex(E164_REGEX, "Teléfono inválido; usa 10 dígitos o formato +52…").optional(),
    ),
    preferred_currency: z.enum(["MXN", "USD", "EUR"]),
    is_customer: z.boolean(),
    is_supplier: z.boolean(),
    is_specifier: z.boolean(),
    notes: z.string().max(4000).default(""),
  })
  .refine((a) => a.is_customer || a.is_supplier || a.is_specifier, {
    message: "Marca al menos un rol: cliente, proveedor o especificador",
    path: ["is_customer"],
  });

export type AccountInput = z.infer<typeof accountInputSchema>;

/** Lee un FormData de la pantalla de alta. */
export function accountFromFormData(fd: FormData) {
  return accountInputSchema.safeParse({
    legal_name: fd.get("legal_name") ?? "",
    trade_name: fd.get("trade_name") ?? "",
    kind: fd.get("kind") ?? "empresa",
    account_type_id: fd.get("account_type_id") ?? "",
    rfc: fd.get("rfc") ?? "",
    email: fd.get("email") ?? "",
    phone_e164: fd.get("phone") ?? "",
    preferred_currency: fd.get("preferred_currency") ?? "MXN",
    is_customer: fd.get("is_customer") === "on",
    is_supplier: fd.get("is_supplier") === "on",
    is_specifier: fd.get("is_specifier") === "on",
    notes: fd.get("notes") ?? "",
  });
}
