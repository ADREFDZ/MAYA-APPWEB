import { z } from "zod";
import { E164_REGEX, normalizePhone } from "./accounts";

export const PASSWORD_MIN = 10;

/** Reglas de contraseña que se muestran en pantalla y se validan en el servidor. */
export const PASSWORD_RULES = [
  { key: "length", label: `Al menos ${PASSWORD_MIN} caracteres`, test: (v: string) => v.length >= PASSWORD_MIN },
  { key: "letter", label: "Una letra", test: (v: string) => /[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(v) },
  { key: "number", label: "Un número", test: (v: string) => /\d/.test(v) },
  { key: "mixed", label: "Mayúsculas y minúsculas", test: (v: string) => /[a-záéíóúñ]/.test(v) && /[A-ZÁÉÍÓÚÑ]/.test(v) },
] as const;

export const profileSchema = z.object({
  full_name: z.string().trim().min(2, "Escribe tu nombre").max(120),
  phone_e164: z.preprocess(
    (v) => (typeof v === "string" ? normalizePhone(v) || undefined : v),
    z.string().regex(E164_REGEX, "Teléfono inválido; usa 10 dígitos o formato +52…").optional(),
  ),
});

export function profileFromFormData(fd: FormData) {
  return profileSchema.safeParse({
    full_name: fd.get("full_name") ?? "",
    phone_e164: fd.get("phone") ?? "",
  });
}

export function passwordSchema(email: string) {
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  return z
    .object({
      current: z.string().min(1, "Escribe tu contraseña actual"),
      next: z.string(),
      confirm: z.string(),
    })
    .superRefine((v, ctx) => {
      for (const rule of PASSWORD_RULES) {
        if (!rule.test(v.next)) ctx.addIssue({ code: "custom", path: ["next"], message: `Falta: ${rule.label.toLowerCase()}` });
      }
      if (local.length >= 4 && v.next.toLowerCase().includes(local)) {
        ctx.addIssue({ code: "custom", path: ["next"], message: "No uses tu correo dentro de la contraseña" });
      }
      if (v.next && v.next === v.current) {
        ctx.addIssue({ code: "custom", path: ["next"], message: "Debe ser distinta de la actual" });
      }
      if (v.next !== v.confirm) {
        ctx.addIssue({ code: "custom", path: ["confirm"], message: "Las contraseñas no coinciden" });
      }
    });
}

export function passwordFromFormData(fd: FormData, email: string) {
  return passwordSchema(email).safeParse({
    current: String(fd.get("current") ?? ""),
    next: String(fd.get("next") ?? ""),
    confirm: String(fd.get("confirm") ?? ""),
  });
}
