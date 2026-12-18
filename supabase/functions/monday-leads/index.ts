/**
 * Edge Function `monday-leads` — manda a Monday «1. Leads» el lead de WhatsApp recién asignado (ADR-126).
 * Solo prospectos nuevos de WhatsApp asignados desde MAYA Systems; no toca nada que ya exista en Monday
 * (los leads de la página web siguen llegando como hoy). Crea el elemento en «1. LEADS POR CONTACTAR»
 * con el vendedor (por su correo), ESTATUS «1. POR CONTACTAR» y ORIGEN «MAYA | WhatsApp Business».
 *
 *   POST { request_id }
 *
 * Seguridad: verify_jwt = true y permiso crm.whatsapp.manage. Secreto: MONDAY_API_TOKEN.
 * Idempotente: si la solicitud ya tiene monday_item_id, regresa ese.
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { MONDAY, columnValues, itemName, todayMx } from "./build.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const env = (k: string) => (Deno.env.get(k) ?? "").trim().replace(/^["']|["']$/g, "");
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class MondayError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

async function canManage(userId: string): Promise<boolean> {
  const { data: roles } = await admin.from("user_roles").select("role_id").eq("user_id", userId);
  const ids = (roles ?? []).map((r) => r.role_id);
  if (!ids.length) return false;
  const { count } = await admin.from("role_permissions").select("role_id", { count: "exact", head: true }).in("role_id", ids).eq("permission_code", "crm.whatsapp.manage");
  return (count ?? 0) > 0;
}

// deno-lint-ignore no-explicit-any
async function monday(query: string, variables: Record<string, unknown>): Promise<any> {
  const res = await fetch("https://api.monday.com/v2", {
    method: "POST",
    headers: { Authorization: env("MONDAY_API_TOKEN"), "Content-Type": "application/json", "API-Version": "2024-10" },
    body: JSON.stringify({ query, variables }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.errors?.length || data?.error_message) {
    const msg = data?.errors?.[0]?.message ?? data?.error_message ?? `Monday respondió ${res.status}`;
    throw new MondayError(`Monday: ${String(msg).slice(0, 300)}`, 502);
  }
  return data.data;
}

async function mondayUserId(email: string | null): Promise<number | null> {
  if (!email) return null;
  const d = await monday("query ($emails: [String]) { users (emails: $emails) { id email } }", { emails: [email] });
  const u = (d?.users ?? []).find((x: { email: string }) => x.email?.toLowerCase() === email.toLowerCase());
  return u ? Number(u.id) : null;
}

async function push(requestId: string) {
  const { data: r } = await admin
    .from("whatsapp_requests")
    .select("id, conversation_id, kind, status, display_name, location_text, phone_e164, profile, summary, notes, details, assigned_contact_id, monday_item_id")
    .eq("id", requestId)
    .maybeSingle();
  if (!r) throw new MondayError("No encontré la solicitud.", 404);
  if (r.monday_item_id) return { ok: true, item_id: r.monday_item_id, duplicate: true };
  if (r.kind !== "prospecto") return { ok: true, skipped: "no es prospecto" };
  if (r.status !== "asignado" || !r.assigned_contact_id) throw new MondayError("La solicitud todavía no está asignada.", 409);

  const { data: rc } = await admin.from("routing_contacts").select("profile_id, contact_name").eq("id", r.assigned_contact_id).maybeSingle();
  let email: string | null = null;
  if (rc?.profile_id) {
    const { data: u } = await admin.auth.admin.getUserById(rc.profile_id);
    email = u?.user?.email ?? null;
  }
  const { data: conv } = await admin.from("conversations").select("ad_referral").eq("id", r.conversation_id).maybeSingle();
  const ad = conv?.ad_referral as Record<string, unknown> | null;
  const data = (r.details && typeof r.details === "object" && typeof (r.details as Record<string, unknown>).data === "object"
    ? (r.details as { data: Record<string, unknown> }).data
    : {}) as Record<string, unknown>;

  const userId = await mondayUserId(email);
  const input = {
    displayName: r.display_name, location: r.location_text, phoneE164: r.phone_e164, profile: r.profile, summary: r.summary,
    notes: [r.notes, userId ? null : `Vendedor asignado en MAYA Systems: ${rc?.contact_name ?? "—"} (no se encontró su usuario en Monday)`].filter(Boolean).join("\n") || null,
    data, adHeadline: ad ? String(ad.headline ?? ad.source_id ?? "Click-to-WhatsApp") : null, mondayUserId: userId, today: todayMx(),
  };
  const d = await monday(
    "mutation ($board: ID!, $group: String!, $name: String!, $values: JSON!) { create_item (board_id: $board, group_id: $group, item_name: $name, column_values: $values) { id } }",
    { board: String(MONDAY.boardId), group: MONDAY.groupId, name: itemName(input), values: JSON.stringify(columnValues(input)) },
  );
  const itemId = String(d?.create_item?.id ?? "");
  if (!itemId) throw new MondayError("Monday no regresó el elemento creado.", 502);
  await admin.from("whatsapp_requests").update({ monday_item_id: itemId, monday_synced_at: new Date().toISOString(), monday_error: null }).eq("id", r.id);
  return { ok: true, item_id: itemId, seller_found: !!userId };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  let requestId = "";
  try {
    if (!env("MONDAY_API_TOKEN")) throw new MondayError("Falta el secreto MONDAY_API_TOKEN en Supabase.", 503);
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
      auth: { persistSession: false },
    });
    const { data: u } = await userClient.auth.getUser();
    if (!u.user) throw new MondayError("Sesión inválida.", 401);
    if (!(await canManage(u.user.id))) throw new MondayError("Tu rol no puede mandar leads a Monday.", 403);
    const body = await req.json().catch(() => ({}));
    requestId = String(body.request_id ?? "");
    if (!UUID.test(requestId)) throw new MondayError("Solicitud no válida.");
    return json(await push(requestId));
  } catch (e) {
    const err = e instanceof MondayError ? e : new MondayError(e instanceof Error ? e.message : "Error inesperado", 500);
    if (UUID.test(requestId)) await admin.from("whatsapp_requests").update({ monday_error: err.message.slice(0, 500) }).eq("id", requestId);
    if (err.status >= 500) console.error("monday-leads:", err.message);
    return json({ error: err.message }, err.status);
  }
});
