/**
 * Edge Function `whatsapp-plantillas` — plantillas de WhatsApp (mensajes que se pueden enviar
 * cuando ya pasaron 24 horas sin respuesta del cliente).
 *
 *   POST { action: "create", name, category, language, body, examples[], buttons[] }  la manda a Meta a revisión
 *   POST { action: "sync" }                                                          trae todas las de Meta y su estado
 *   POST { action: "delete", id }                                                    la borra en Meta y aquí
 *
 * Seguridad: verify_jwt = true y permiso crm.whatsapp.manage. La tabla whatsapp_templates solo la escribe
 * esta función. Secretos: WHATSAPP_TOKEN (con whatsapp_business_management), opcional GRAPH_API_VERSION
 * y WHATSAPP_WABA_ID (si el canal no tiene waba_id, p. ej. el número de prueba de Meta).
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { fromMeta, metaPayload, validateTemplate } from "./rules.ts";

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

class TplError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

// deno-lint-ignore no-explicit-any
type G = any;

async function call(path: string, method = "GET", body?: unknown): Promise<{ ok: boolean; data: G }> {
  const token = env("WHATSAPP_TOKEN");
  if (!token) throw new TplError("Falta el secreto WHATSAPP_TOKEN.", 503);
  const res = await fetch(`${graph()}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

function metaError(d: G): string {
  const e = d?.error;
  if (!e) return "Meta no respondió.";
  return [e.error_user_title, e.error_user_msg || e.message].filter(Boolean).join(": ") || "Error de Meta";
}

async function canManage(userId: string): Promise<boolean> {
  const { data: profile } = await admin.from("profiles").select("is_active").eq("id", userId).maybeSingle();
  if (!profile?.is_active) return false;
  const { data: roles } = await admin.from("user_roles").select("role_id").eq("user_id", userId);
  const ids = (roles ?? []).map((r) => r.role_id);
  if (!ids.length) return false;
  const { count } = await admin.from("role_permissions").select("role_id", { count: "exact", head: true }).in("role_id", ids).eq("permission_code", "crm.whatsapp.manage");
  return (count ?? 0) > 0;
}

/** Cuenta de WhatsApp Business: la del número real conectado; si no hay, la del secreto. */
async function wabaId(): Promise<string> {
  const { data } = await admin
    .from("channels")
    .select("waba_id, is_test")
    .eq("kind", "whatsapp")
    .eq("is_active", true)
    .not("waba_id", "is", null)
    .order("is_test", { ascending: true })
    .limit(1)
    .maybeSingle();
  const id = String(data?.waba_id ?? env("WHATSAPP_WABA_ID")).replace(/\D/g, "");
  if (!id) throw new TplError("No hay cuenta de WhatsApp Business configurada. Agrega el secreto WHATSAPP_WABA_ID o conecta el número.", 409);
  return id;
}

async function create(body: G, userId: string) {
  const v = validateTemplate(body);
  if (!v.ok) throw new TplError(v.error);
  const waba = await wabaId();
  const { data: dup } = await admin.from("whatsapp_templates").select("id").eq("waba_id", waba).eq("name", v.value.name).eq("language", v.value.language).maybeSingle();
  if (dup) throw new TplError("Ya existe una plantilla con ese nombre en ese idioma.");

  const r = await call(`${waba}/message_templates`, "POST", metaPayload(v.value));
  if (!r.ok) throw new TplError(`Meta no aceptó la plantilla: ${metaError(r.data)}`, 502);

  const { data, error } = await admin
    .from("whatsapp_templates")
    .insert({
      waba_id: waba,
      meta_id: r.data?.id ? String(r.data.id) : null,
      name: v.value.name,
      language: v.value.language,
      // Meta puede cambiar la categoría al revisarla; se guarda la que regresa.
      category: String(r.data?.category ?? v.value.category).toUpperCase(),
      status: String(r.data?.status ?? "PENDING").toUpperCase(),
      body: v.value.body,
      examples: v.value.examples,
      buttons: v.value.buttons,
      created_by: userId,
    })
    .select("id, status")
    .single();
  if (error) throw new TplError(`Meta la recibió, pero no se pudo guardar aquí: ${error.message}`, 500);
  return data;
}

async function sync() {
  const waba = await wabaId();
  const all: G[] = [];
  const base = `${waba}/message_templates?fields=id,name,language,category,status,rejected_reason,components&limit=100`;
  let path: string | null = base;
  for (let page = 0; path && page < 10; page++) {
    const r = await call(path);
    if (!r.ok) throw new TplError(`No se pudo leer las plantillas de Meta: ${metaError(r.data)}`, 502);
    all.push(...(r.data?.data ?? []));
    const after: string | undefined = r.data?.paging?.next ? r.data?.paging?.cursors?.after : undefined;
    path = after ? `${base}&after=${encodeURIComponent(after)}` : null;
  }
  const rows = all.map((t) => ({ waba_id: waba, ...fromMeta(t) })).filter((t) => /^[a-z0-9_]{1,100}$/.test(t.name));
  if (rows.length) {
    const { error } = await admin.from("whatsapp_templates").upsert(rows, { onConflict: "waba_id,name,language" });
    if (error) throw new TplError(`No se pudo guardar: ${error.message}`, 500);
  }
  // Las que ya no existen en Meta se quitan de la lista.
  const keep = new Set(rows.map((t) => `${t.name}|${t.language}`));
  const { data: local } = await admin.from("whatsapp_templates").select("id, name, language").eq("waba_id", waba);
  const gone = (local ?? []).filter((t) => !keep.has(`${t.name}|${t.language}`)).map((t) => t.id);
  if (gone.length) await admin.from("whatsapp_templates").delete().in("id", gone);
  return { total: rows.length, removed: gone.length };
}

async function remove(body: G) {
  if (typeof body.id !== "string" || !UUID.test(body.id)) throw new TplError("Plantilla no válida.");
  const { data: t } = await admin.from("whatsapp_templates").select("id, waba_id, meta_id, name").eq("id", body.id).maybeSingle();
  if (!t) throw new TplError("No encontré la plantilla.", 404);
  if (t.meta_id) {
    const r = await call(`${t.waba_id}/message_templates?name=${encodeURIComponent(t.name)}&hsm_id=${encodeURIComponent(t.meta_id)}`, "DELETE");
    if (!r.ok) throw new TplError(`Meta no la borró: ${metaError(r.data)}`, 502);
  }
  await admin.from("whatsapp_templates").delete().eq("id", t.id);
  return { deleted: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  try {
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
      auth: { persistSession: false },
    });
    const { data: u } = await userClient.auth.getUser();
    if (!u.user) throw new TplError("Sesión inválida.", 401);
    if (!(await canManage(u.user.id))) throw new TplError("Tu rol no tiene permiso para manejar plantillas.", 403);

    const body = await req.json().catch(() => ({}));
    if (body.action === "create") return json(await create(body, u.user.id));
    if (body.action === "sync") return json(await sync());
    if (body.action === "delete") return json(await remove(body));
    throw new TplError("Acción no válida.");
  } catch (e) {
    const err = e instanceof TplError ? e : new TplError(e instanceof Error ? e.message : "Error inesperado", 500);
    if (err.status >= 500) console.error("whatsapp-plantillas:", err.message);
    return json({ error: err.message }, err.status);
  }
});
