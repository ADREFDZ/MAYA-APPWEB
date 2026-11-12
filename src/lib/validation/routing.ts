import { z } from "zod";
import { E164_REGEX, normalizePhone } from "./accounts";

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** Responsable al que el bot de WhatsApp canaliza (tabla routing_contacts). */
export const routingContactSchema = z.object({
  id: z.string().uuid(),
  contact_name: z.string().trim().min(2, "Escribe el nombre").max(80),
  whatsapp_e164: z.preprocess(
    (v) => (typeof v === "string" ? normalizePhone(v) || undefined : v),
    z.string().regex(E164_REGEX, "WhatsApp inválido; usa 10 dígitos o formato +52…").optional(),
  ),
  profile_id: z.preprocess(emptyToUndefined, z.string().uuid().optional()),
  is_active: z.boolean(),
});

export type RoutingContactInput = z.infer<typeof routingContactSchema>;

export function routingContactFromFormData(fd: FormData) {
  return routingContactSchema.safeParse({
    id: fd.get("id"),
    contact_name: fd.get("contact_name") ?? "",
    whatsapp_e164: fd.get("whatsapp") ?? "",
    profile_id: fd.get("profile_id") ?? "",
    is_active: fd.get("is_active") === "on",
  });
}
