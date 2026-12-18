/**
 * Edge Function `whatsapp-enviar` — Bandeja de WhatsApp (Parte 2).
 * La usa CRM → Bandeja para contestar como persona. Solo crm.inbox.manage (Administrador y Marketing).
 *
 *   POST { action: "send_text",  conversation_id, text, client_ref }
 *   POST { action: "send_media", conversation_id, storage_path, caption?, client_ref }
 *        (el archivo ya está en whatsapp-media/outbound/…; lo sube la Bandeja)
 *   POST { action: "send_template", conversation_id, template_id, params[], client_ref }
 *        (plantilla aprobada por Meta; es lo único que se puede mandar pasadas 24 h, ADR-125)
 *   POST { action: "take",       conversation_id }   tomar la conversación: el bot se calla
 *   POST { action: "release",    conversation_id }   regresar la conversación al bot
 *
 * Reglas: ventana de 24 h (después solo plantillas, Parte 5); un envío por client_ref (sin duplicados);
 * el mensaje se guarda antes de enviarse («sending») y se actualiza a «sent» o «failed»; los estados
 * «delivered» y «read» llegan por el webhook. Secretos: WHATSAPP_TOKEN y opcional GRAPH_API_VERSION.
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { MAX_CAPTION, MAX_TEXT, checkFile, checkTemplateParams, kindFor, renderTemplate, toRecipient, windowOpen } from "./rules.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const env = (k: string) => (Deno.env.get(k) ?? "").trim().replace(/^["']|["']$/g, "");
const graph = () => `https://graph.facebook.com/${env("GRAPH_API_VERSION") || "v25.0"}`;
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class SendError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

async function canUseInbox(userId: string): Promise<boolean> {
  const { data: profile } = await admin.from("profiles").select("is_active").eq("id", userId).maybeSingle();
  if (!profile?.is_active) return false;
  const { data: roles } = await admin.from("user_roles").select("role_id").eq("user_id", userId);
  const ids = (roles ?? []).map((r) => r.role_id);
  if (!ids.length) return false;
  const { count } = await admin.from("role_permissions").select("role_id", { count: "exact", head: true }).in("role_id", ids).eq("permission_code", "crm.inbox.manage");
  return (count ?? 0) > 0;
}

type Ctx = { convId: string; phoneId: string; wabaId: string | null; isTest: boolean; to: string; windowExpiresAt: string | null; status: string; takenBy: string | null };

async function loadConversation(id: unknown): Promise<Ctx> {
  if (typeof id !== "string" || !UUID.test(id)) throw new SendError("Conversación no válida.");
  const { data: c } = await admin
    .from("conversations")
    .select("id, status, taken_by, window_expires_at, channel:channels (external_id, is_active, kind, connection_status, waba_id, is_test), identity:channel_identities (external_id)")
    .eq("id", id)
    .maybeSingle();
  if (!c) throw new SendError("No encontré la conversación.", 404);
  // deno-lint-ignore no-explicit-any
  const ch = c.channel as any, who = c.identity as any;
  if (ch?.kind !== "whatsapp") throw new SendError("Esta conversación no es de WhatsApp.");
  if (!ch?.is_active || ch?.connection_status === "disconnected") throw new SendError("El número de WhatsApp de esta conversación no está conectado.", 409);
  return { convId: c.id, phoneId: ch.external_id, wabaId: ch.waba_id ?? null, isTest: !!ch.is_test, to: toRecipient(String(who?.external_id ?? "")), windowExpiresAt: c.window_expires_at, status: c.status, takenBy: c.taken_by };
}

/** Si ya existe un mensaje con ese client_ref, se regresa el mismo (reintento de la Bandeja). */
async function existing(clientRef: string) {
  const { data } = await admin.from("messages").select("id, status, error").eq("client_ref", clientRef).maybeSingle();
  return data;
}

async function takeConversation(ctx: Ctx, userId: string) {
  await admin.from("conversations").update({
    status: "human",
    taken_by: userId,
    taken_at: new Date().toISOString(),
    bot_paused_until: null, // sin fecha: el bot espera hasta «Regresar al bot»
    needs_human: false,
  }).eq("id", ctx.convId);
}

// deno-lint-ignore no-explicit-any
async function postGraph(path: string, body: BodyInit, isJson: boolean): Promise<{ ok: boolean; data: any }> {
  const res = await fetch(`${graph()}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env("WHATSAPP_TOKEN")}`, ...(isJson ? { "Content-Type": "application/json" } : {}) },
    body,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok && !data?.error, data };
}
// deno-lint-ignore no-explicit-any
const metaError = (d: any) => String(d?.error?.error_data?.details ?? d?.error?.error_user_msg ?? d?.error?.message ?? "WhatsApp no aceptó el mensaje").slice(0, 300);

async function send(ctx: Ctx, rowId: string, payload: Record<string, unknown>) {
  const r = await postGraph(`${ctx.phoneId}/messages`, JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: ctx.to, ...payload }), true);
  const wamid = r.data?.messages?.[0]?.id ?? null;
  await admin.from("messages").update(r.ok ? { status: "sent", external_id: wamid, error: null } : { status: "failed", error: metaError(r.data) }).eq("id", rowId);
  if (!r.ok) throw new SendError(`No se envió: ${metaError(r.data)}`, 502);
  return { message_id: rowId, external_id: wamid, status: "sent" };
}

async function sendText(body: Record<string, unknown>, userId: string) {
  const ctx = await loadConversation(body.conversation_id);
  const text = String(body.text ?? "").trim();
  const clientRef = String(body.client_ref ?? "");
  if (!text) throw new SendError("Escribe un mensaje.");
  if (text.length > MAX_TEXT) throw new SendError(`El mensaje es muy largo (máximo ${MAX_TEXT} caracteres).`);
  if (!UUID.test(clientRef)) throw new SendError("Falta el identificador del envío.");
  const dup = await existing(clientRef);
  if (dup) return { message_id: dup.id, status: dup.status, duplicate: true };
  if (!windowOpen(ctx.windowExpiresAt)) throw new SendError("Pasaron más de 24 horas desde el último mensaje del cliente. Para escribirle hay que usar una plantilla aprobada.", 409);

  const { data: row, error } = await admin.from("messages").insert({
    conversation_id: ctx.convId, direction: "out", author: "user", sent_by: userId, client_ref: clientRef,
    msg_type: "text", body: text, payload: { text }, status: "sending",
  }).select("id").single();
  if (error) throw new SendError("No se pudo guardar el mensaje.", 500);
  await takeConversation(ctx, userId);
  return send(ctx, row.id, { type: "text", text: { body: text, preview_url: true } });
}

async function sendMedia(body: Record<string, unknown>, userId: string) {
  const ctx = await loadConversation(body.conversation_id);
  const path = String(body.storage_path ?? "");
  const caption = String(body.caption ?? "").trim().slice(0, MAX_CAPTION);
  const clientRef = String(body.client_ref ?? "");
  if (!path.startsWith(`outbound/${ctx.convId}/`) || path.includes("..")) throw new SendError("Archivo no válido.");
  if (!UUID.test(clientRef)) throw new SendError("Falta el identificador del envío.");
  const dup = await existing(clientRef);
  if (dup) return { message_id: dup.id, status: dup.status, duplicate: true };
  if (!windowOpen(ctx.windowExpiresAt)) throw new SendError("Pasaron más de 24 horas desde el último mensaje del cliente. Para escribirle hay que usar una plantilla aprobada.", 409);

  const dl = await admin.storage.from("whatsapp-media").download(path);
  if (dl.error || !dl.data) throw new SendError("No encontré el archivo subido. Vuelve a adjuntarlo.", 404);
  const blob = dl.data;
  const mime = blob.type || "application/octet-stream";
  const problem = checkFile(mime, blob.size);
  if (problem) throw new SendError(problem);
  const kind = kindFor(mime);
  const filename = path.split("/").pop()!.replace(/^[0-9a-f-]{36}-/i, "");

  const { data: row, error } = await admin.from("messages").insert({
    conversation_id: ctx.convId, direction: "out", author: "user", sent_by: userId, client_ref: clientRef,
    msg_type: kind, body: caption || `[${{ image: "imagen", video: "video", audio: "audio", document: "documento" }[kind]}] ${kind === "document" ? filename : ""}`.trim(),
    payload: { storage_path: path }, status: "sending",
    media_mime: mime, media_filename: filename, media_size: blob.size, media_path: path, media_status: "uploading",
  }).select("id").single();
  if (error) throw new SendError("No se pudo guardar el mensaje.", 500);
  await takeConversation(ctx, userId);

  // 1) Subir el archivo a WhatsApp
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mime);
  form.append("file", new File([blob], filename, { type: mime }));
  const up = await postGraph(`${ctx.phoneId}/media`, form, false);
  if (!up.ok || !up.data?.id) {
    await admin.from("messages").update({ status: "failed", media_status: "stored", error: metaError(up.data) }).eq("id", row.id);
    throw new SendError(`WhatsApp no aceptó el archivo: ${metaError(up.data)}`, 502);
  }
  await admin.from("messages").update({ media_id: up.data.id, media_status: "stored" }).eq("id", row.id);

  // 2) Enviar el mensaje con el archivo
  const media: Record<string, unknown> = { id: up.data.id };
  if (caption && kind !== "audio") media.caption = caption;
  if (kind === "document") media.filename = filename;
  return send(ctx, row.id, { type: kind, [kind]: media });
}

async function sendTemplate(body: Record<string, unknown>, userId: string) {
  const ctx = await loadConversation(body.conversation_id);
  const clientRef = String(body.client_ref ?? "");
  const templateId = String(body.template_id ?? "");
  if (!UUID.test(clientRef)) throw new SendError("Falta el identificador del envío.");
  if (!UUID.test(templateId)) throw new SendError("Elige una plantilla.");
  const dup = await existing(clientRef);
  if (dup) return { message_id: dup.id, status: dup.status, duplicate: true };

  const { data: t } = await admin.from("whatsapp_templates").select("id, waba_id, name, language, status, body").eq("id", templateId).maybeSingle();
  if (!t) throw new SendError("No encontré la plantilla.", 404);
  if (t.status !== "APPROVED") throw new SendError("Esa plantilla todavía no está aprobada por Meta.", 409);
  // Una plantilla solo sirve en la cuenta de WhatsApp donde se creó.
  if (ctx.wabaId ? t.waba_id !== ctx.wabaId : !ctx.isTest) throw new SendError("Esa plantilla es de otra cuenta de WhatsApp; no sirve para este número.", 409);
  const params = checkTemplateParams(String(t.body ?? ""), body.params);
  if (!params.ok) throw new SendError(params.error);
  const text = renderTemplate(String(t.body ?? ""), params.value);

  const { data: row, error } = await admin.from("messages").insert({
    conversation_id: ctx.convId, direction: "out", author: "user", sent_by: userId, client_ref: clientRef,
    msg_type: "template", body: text, payload: { template: t.name, language: t.language, params: params.value }, status: "sending",
  }).select("id").single();
  if (error) throw new SendError("No se pudo guardar el mensaje.", 500);
  await takeConversation(ctx, userId);
  const components = params.value.length ? [{ type: "body", parameters: params.value.map((v) => ({ type: "text", text: v })) }] : [];
  return send(ctx, row.id, { type: "template", template: { name: t.name, language: { code: t.language }, components } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  try {
    if (!env("WHATSAPP_TOKEN")) throw new SendError("Falta el secreto WHATSAPP_TOKEN en Supabase.", 503);
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
      auth: { persistSession: false },
    });
    const { data: u } = await userClient.auth.getUser();
    if (!u.user) throw new SendError("Sesión inválida.", 401);
    if (!(await canUseInbox(u.user.id))) throw new SendError("Tu rol no tiene acceso a la Bandeja de WhatsApp.", 403);

    const body = await req.json().catch(() => ({}));
    switch (body.action) {
      case "send_text": return json(await sendText(body, u.user.id));
      case "send_media": return json(await sendMedia(body, u.user.id));
      case "send_template": return json(await sendTemplate(body, u.user.id));
      case "take": {
        const ctx = await loadConversation(body.conversation_id);
        await takeConversation(ctx, u.user.id);
        return json({ ok: true });
      }
      case "release": {
        const ctx = await loadConversation(body.conversation_id);
        await admin.from("conversations").update({ status: "bot", taken_by: null, taken_at: null, bot_paused_until: null }).eq("id", ctx.convId);
        return json({ ok: true });
      }
      default: throw new SendError("Acción no válida.");
    }
  } catch (e) {
    const err = e instanceof SendError ? e : new SendError(e instanceof Error ? e.message : "Error inesperado", 500);
    if (err.status >= 500) console.error("whatsapp-enviar:", err.message);
    return json({ error: err.message }, err.status);
  }
});
