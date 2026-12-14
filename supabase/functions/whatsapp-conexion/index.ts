/**
 * Edge Function `whatsapp-conexion` — conecta el número real de MAYA por coexistencia
 * (sigue funcionando en la app de WhatsApp Business del celular y además en la API / bot).
 *
 * La pantalla Administración → WhatsApp → Conexión abre el registro de Meta (Embedded Signup con
 * featureType "whatsapp_business_app_onboarding") y manda aquí el resultado:
 *
 *   POST { action: "connect", code, waba_id, phone_number_id? }
 *     1. Cambia el código por un token del negocio (nunca sale de esta función ni se guarda).
 *     2. Suscribe la app a la cuenta de WhatsApp Business (WABA) para recibir los webhooks.
 *     3. Registra el canal real (is_test = false). En coexistencia NO se llama /register.
 *     4. Pide la sincronización de contactos y luego la del historial (solo una vez; Meta da 24 h).
 *   POST { action: "status", channel_id }            revisa el número con WHATSAPP_TOKEN
 *   POST { action: "sync", channel_id, kind }        reintenta una sincronización que falló (dentro de 24 h)
 *
 * Seguridad: verify_jwt = true y permiso crm.whatsapp.manage. Secretos: META_APP_ID, META_APP_SECRET,
 * WHATSAPP_TOKEN (usuario del sistema con acceso a la WABA real) y opcional GRAPH_API_VERSION.
 */
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const env = (k: string) => (Deno.env.get(k) ?? "").trim().replace(/^["']|["']$/g, "");
const graph = () => `https://graph.facebook.com/${env("GRAPH_API_VERSION") || "v25.0"}`;
const SYNC_WINDOW_MS = 24 * 3600_000;

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

class ConnError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

// deno-lint-ignore no-explicit-any
type G = any;
async function call(path: string, token: string, method = "GET", body?: unknown): Promise<{ ok: boolean; data: G }> {
  const res = await fetch(`${graph()}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok && !data?.error, data };
}
const metaError = (d: G) => String(d?.error?.error_user_msg ?? d?.error?.message ?? "Meta no respondió como se esperaba").slice(0, 300);
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

async function canManage(userId: string): Promise<boolean> {
  const { data: profile } = await admin.from("profiles").select("is_active").eq("id", userId).maybeSingle();
  if (!profile?.is_active) return false;
  const { data: roles } = await admin.from("user_roles").select("role_id").eq("user_id", userId);
  const ids = (roles ?? []).map((r) => r.role_id);
  if (!ids.length) return false;
  const { count } = await admin.from("role_permissions").select("role_id", { count: "exact", head: true }).in("role_id", ids).eq("permission_code", "crm.whatsapp.manage");
  return (count ?? 0) > 0;
}

type SyncKind = "contacts" | "history";
async function requestSync(channelId: string, phoneId: string, token: string, kind: SyncKind) {
  const r = await call(`${phoneId}/smb_app_data`, token, "POST", {
    messaging_product: "whatsapp",
    sync_type: kind === "contacts" ? "smb_app_state_sync" : "history",
  });
  const col = kind === "contacts" ? "contacts" : "history";
  const patch = r.ok
    ? { [`${col}_sync_status`]: "requested", [`${col}_sync_request_id`]: String(r.data?.request_id ?? "") || null }
    : { [`${col}_sync_status`]: "failed", last_error: `${kind === "contacts" ? "Contactos" : "Historial"}: ${metaError(r.data)}` };
  await admin.from("channels").update(patch).eq("id", channelId);
  return { ok: r.ok, request_id: r.data?.request_id ?? null, error: r.ok ? null : metaError(r.data) };
}

async function connect(body: G) {
  const code = String(body.code ?? "").trim();
  const wabaId = digits(body.waba_id);
  let phoneId = digits(body.phone_number_id);
  if (!code || !wabaId) throw new ConnError("Faltan datos del registro de Meta (código o cuenta de WhatsApp Business). Vuelve a intentarlo.");
  if (!env("META_APP_ID") || !env("META_APP_SECRET")) throw new ConnError("Faltan los secretos META_APP_ID o META_APP_SECRET en Supabase (Edge Functions → Secrets).", 503);

  // 1) Código → token del negocio (solo en memoria)
  const ex = await fetch(
    `${graph()}/oauth/access_token?client_id=${encodeURIComponent(env("META_APP_ID"))}&client_secret=${encodeURIComponent(env("META_APP_SECRET"))}&code=${encodeURIComponent(code)}`,
  );
  const exData = await ex.json().catch(() => ({}));
  const bizToken = String(exData?.access_token ?? "");
  if (!ex.ok || !bizToken) throw new ConnError(`Meta no aceptó el código del registro: ${metaError(exData)}. El código dura unos minutos; vuelve a conectar.`, 502);

  // 2) Número (si el evento no lo trajo, se toma de la WABA)
  if (!phoneId) {
    const list = await call(`${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name`, bizToken);
    const nums = (list.data?.data ?? []) as G[];
    if (nums.length !== 1) throw new ConnError(nums.length ? "La cuenta tiene varios números; vuelve a conectar eligiendo el número." : "La cuenta de WhatsApp Business no tiene números.", 409);
    phoneId = digits(nums[0].id);
  }
  const info = await call(`${phoneId}?fields=id,display_phone_number,verified_name,is_on_biz_app,platform_type`, bizToken);
  if (!info.ok) throw new ConnError(`No se pudo leer el número en Meta: ${metaError(info.data)}`, 502);
  const coexistence = info.data?.is_on_biz_app === true;

  // 3) Webhooks: suscribir la app a la WABA
  const sub = await call(`${wabaId}/subscribed_apps`, bizToken, "POST");
  if (!sub.ok) throw new ConnError(`No se pudo suscribir la app a la cuenta de WhatsApp: ${metaError(sub.data)}`, 502);

  // 4) Canal real
  const display = String(info.data?.display_phone_number ?? "");
  const verified = String(info.data?.verified_name ?? "");
  const { data: channel, error } = await admin
    .from("channels")
    .upsert(
      {
        kind: "whatsapp",
        external_id: phoneId,
        name: `WhatsApp · ${verified || "MAYA"}${display ? ` (${display})` : ""}`,
        is_test: false,
        is_active: true,
        waba_id: wabaId,
        display_phone: display || null,
        verified_name: verified || null,
        coexistence,
        connection_status: "connected",
        connected_at: new Date().toISOString(),
        disconnected_at: null,
        disconnect_reason: null,
        last_error: null,
      },
      { onConflict: "kind,external_id" },
    )
    .select("id, contacts_sync_status, history_sync_status")
    .single();
  if (error) throw new ConnError(`El número se conectó en Meta pero no se pudo registrar el canal: ${error.message}`, 500);

  // 5) Sincronizaciones (solo coexistencia; primero contactos, luego historial; una sola vez cada una)
  let contacts = null, history = null;
  if (coexistence) {
    if (["not_requested", "failed"].includes(channel.contacts_sync_status)) contacts = await requestSync(channel.id, phoneId, bizToken, "contacts");
    if (["not_requested", "failed"].includes(channel.history_sync_status)) history = await requestSync(channel.id, phoneId, bizToken, "history");
  }

  // 6) ¿El token del bot (usuario del sistema) puede usar el número? Sin eso el bot no podrá contestar.
  const botCheck = env("WHATSAPP_TOKEN") ? await call(`${phoneId}?fields=id`, env("WHATSAPP_TOKEN")) : { ok: false, data: {} };

  return {
    channel_id: channel.id,
    phone_number_id: phoneId,
    display_phone: display,
    verified_name: verified,
    coexistence,
    platform_type: info.data?.platform_type ?? null,
    contacts,
    history,
    bot_token_ok: botCheck.ok,
    warnings: [
      ...(coexistence ? [] : ["Meta no reporta este número como coexistencia (is_on_biz_app = false). Revisa que lo hayas conectado desde la app de WhatsApp Business."]),
      ...(botCheck.ok ? [] : ["El token del bot (WHATSAPP_TOKEN) todavía no tiene acceso a este número. Asigna la cuenta de WhatsApp al usuario del sistema en Business Manager y genera el token de nuevo."]),
    ],
  };
}

async function loadChannel(id: unknown) {
  const { data } = await admin.from("channels").select("*").eq("id", String(id ?? "")).eq("kind", "whatsapp").maybeSingle();
  if (!data) throw new ConnError("Canal no encontrado.", 404);
  return data;
}

async function status(body: G) {
  const ch = await loadChannel(body.channel_id);
  const token = env("WHATSAPP_TOKEN");
  if (!token) throw new ConnError("Falta el secreto WHATSAPP_TOKEN.", 503);
  const info = await call(`${ch.external_id}?fields=id,display_phone_number,verified_name,quality_rating,is_on_biz_app,platform_type,name_status`, token);
  if (info.ok) {
    await admin.from("channels").update({
      display_phone: info.data.display_phone_number ?? ch.display_phone,
      verified_name: info.data.verified_name ?? ch.verified_name,
      ...(typeof info.data.is_on_biz_app === "boolean" ? { coexistence: info.data.is_on_biz_app } : {}),
    }).eq("id", ch.id);
  }
  return { ok: info.ok, meta: info.ok ? info.data : null, error: info.ok ? null : metaError(info.data) };
}

async function sync(body: G) {
  const ch = await loadChannel(body.channel_id);
  const kind: SyncKind = body.kind === "history" ? "history" : "contacts";
  const current = kind === "contacts" ? ch.contacts_sync_status : ch.history_sync_status;
  if (!ch.coexistence) throw new ConnError("Este canal no está en coexistencia.");
  if (!["not_requested", "failed"].includes(current)) throw new ConnError("Esta sincronización ya se pidió; Meta solo la permite una vez.");
  if (!ch.connected_at || Date.now() - new Date(ch.connected_at).getTime() > SYNC_WINDOW_MS) {
    throw new ConnError("Pasaron más de 24 horas desde la conexión. Para sincronizar hay que desconectar el número en el celular y conectarlo de nuevo.", 409);
  }
  if (kind === "history" && !["requested", "done"].includes(ch.contacts_sync_status)) {
    throw new ConnError("Primero sincroniza los contactos; después el historial.");
  }
  return requestSync(ch.id, ch.external_id, env("WHATSAPP_TOKEN"), kind);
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
    if (!u.user) throw new ConnError("Sesión inválida.", 401);
    if (!(await canManage(u.user.id))) throw new ConnError("Tu rol no tiene permiso para conectar WhatsApp.", 403);

    const body = await req.json().catch(() => ({}));
    if (body.action === "connect") return json(await connect(body));
    if (body.action === "status") return json(await status(body));
    if (body.action === "sync") return json(await sync(body));
    throw new ConnError("Acción no válida.");
  } catch (e) {
    const err = e instanceof ConnError ? e : new ConnError(e instanceof Error ? e.message : "Error inesperado", 500);
    if (err.status >= 500) console.error("whatsapp-conexion:", err.message);
    return json({ error: err.message }, err.status);
  }
});
