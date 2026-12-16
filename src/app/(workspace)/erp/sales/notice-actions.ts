"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/erp/inventory";

/** Aviso de material disponible: preparar, enviar, revocar y firmar. Las reglas viven en la base de datos. */
export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const uuid = z.uuid();
const signSchema = z.object({
  name: z.string().trim().min(3, "Escribe tu nombre.").max(120),
  accept: z.literal(true, { message: "Hay que marcar «Enterado»." }),
  signature: z.string().startsWith("data:image/png;base64,", "Falta la firma.").max(300_000, "La firma es demasiado grande."),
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

export async function createNotice(orderId: string): Promise<ActionResult> {
  if (!uuid.safeParse(orderId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_notice_create", { p_order: orderId });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo preparar el aviso.") };
  return { ok: true };
}

export async function linkNotice(noticeId: string, sentTo: string): Promise<ActionResult<{ url: string }>> {
  if (!uuid.safeParse(noticeId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_notice_link", { p_notice: noticeId, p_sent_to: String(sentTo ?? "").slice(0, 200) });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo crear el enlace.") };
  return { ok: true, data: { url: `${await appOrigin()}/firma/aviso/${data as string}` } };
}

export async function revokeNotice(noticeId: string): Promise<ActionResult> {
  if (!uuid.safeParse(noticeId).success) return { ok: false, error: "Datos inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_notice_revoke", { p_notice: noticeId });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo revocar el enlace.") };
  return { ok: true };
}

export async function signNotice(noticeId: string, values: unknown): Promise<ActionResult> {
  if (!uuid.safeParse(noticeId).success) return { ok: false, error: "Datos inválidos." };
  const parsed = signSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la firma." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("erp_notice_sign", { p_notice: noticeId, p: { ...parsed.data, ...(await signer()) } });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la firma.") };
  return { ok: true };
}

/** Firma desde el enlace (sin cuenta). */
export async function signNoticePublic(token: string, values: unknown): Promise<ActionResult<{ folio: string; signed_at: string; signed_name: string; doc_hash: string; free_until: string }>> {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return { ok: false, error: "El enlace no es válido." };
  const parsed = signSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa la firma." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_notice_public_sign", { p_token: token, p: { ...parsed.data, ...(await signer()) } });
  if (error || !data) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la firma. Intenta de nuevo.") };
  return { ok: true, data: data as { folio: string; signed_at: string; signed_name: string; doc_hash: string; free_until: string } };
}
