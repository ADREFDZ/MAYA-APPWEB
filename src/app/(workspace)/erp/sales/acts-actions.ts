"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/erp/inventory";

/** Fotos de la remisión y acta de entrega. Las reglas viven en la base de datos. */
export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const uuid = z.uuid();
const signSchema = z.object({
  name: z.string().trim().min(3, "Escribe el nombre de quien recibe.").max(120),
  accept: z.literal(true, { message: "Hay que aceptar el texto del acta." }),
  signature: z.string().startsWith("data:image/png;base64,", "Falta la firma.").max(300_000, "La firma es demasiado grande."),
  lines: z
    .array(z.object({ line_id: z.uuid(), condition: z.enum(["bien", "detalle"], { message: "Marca cómo llegó cada renglón." }), note: z.string().trim().max(300) }))
    .min(1)
    .max(300),
});

async function signer() {
  const h = await headers();
  return { ip: (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "").trim().slice(0, 120), ua: (h.get("user-agent") ?? "").slice(0, 300) };
}
async function appOrigin() {
  const fixed = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (fixed) return fixed;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/** Registra una foto ya subida al bucket privado «remisiones». */
export async function addDeliveryPhoto(deliveryId: string, kind: "carga" | "acta", path: string, lineId: string | null, caption: string | null): Promise<ActionResult> {
  if (!uuid.safeParse(deliveryId).success || !["carga", "acta"].includes(kind) || !path.startsWith(`${deliveryId}/${kind}/`) || (lineId && !uuid.safeParse(lineId).success)) {
    return { ok: false, error: "Foto inválida." };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_delivery_photo_add", { p_delivery: deliveryId, p_kind: kind, p_path: path, p_line: lineId, p_caption: caption?.slice(0, 200) ?? null });
  if (error) {
    await supabase.storage.from("remisiones").remove([path]); // no dejar el archivo suelto
    return { ok: false, error: friendlyDbError(error, "No se pudo guardar la foto.") };
  }
  return { ok: true };
}

export async function removeDeliveryPhoto(photoId: string): Promise<ActionResult> {
  if (!uuid.safeParse(photoId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_delivery_photo_remove", { p_photo: photoId });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo quitar la foto.") };
  if (typeof data === "string") await supabase.storage.from("remisiones").remove([data]);
  return { ok: true };
}

export async function linkAct(deliveryId: string, sentTo: string): Promise<ActionResult<{ url: string }>> {
  if (!uuid.safeParse(deliveryId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_act_link", { p_delivery: deliveryId, p_sent_to: String(sentTo ?? "").slice(0, 200) });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo crear el enlace.") };
  return { ok: true, data: { url: `${await appOrigin()}/firma/acta/${data as string}` } };
}

export async function revokeAct(deliveryId: string): Promise<ActionResult> {
  if (!uuid.safeParse(deliveryId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_act_revoke", { p_delivery: deliveryId });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo revocar el enlace.") };
  return { ok: true };
}

export async function signAct(deliveryId: string, values: unknown): Promise<ActionResult> {
  if (!uuid.safeParse(deliveryId).success) return { ok: false, error: "Datos inválidos." };
  const parsed = signSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa el acta." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_act_sign", { p_delivery: deliveryId, p: { ...parsed.data, ...(await signer()) } });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar el acta.") };
  return { ok: true };
}

/** Firma desde el enlace (sin cuenta). */
export async function signActPublic(token: string, values: unknown): Promise<ActionResult<{ signed_at: string; signed_name: string; doc_hash: string }>> {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return { ok: false, error: "El enlace no es válido." };
  const parsed = signSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa el acta." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_act_public_sign", { p_token: token, p: { ...parsed.data, ...(await signer()) } });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo guardar el acta. Intenta de nuevo.") };
  return { ok: true, data: data as { signed_at: string; signed_name: string; doc_hash: string } };
}
