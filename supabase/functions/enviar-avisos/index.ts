/**
 * Edge Function `enviar-avisos` — manda por correo los avisos que administración prendió (Administración → Avisos).
 *
 *   POST { action: "queue" }  con x-cron-key  → lo llama pg_cron cada 2 min: procesa los avisos «pendiente»
 *   POST { action: "test" }   con la sesión    → «Mandarme un correo de prueba» (solo admin.users.manage)
 *
 * Gmail por SMTP en el puerto 465 (Supabase bloquea 25 y 587). Secretos: SMTP_USER (info@gpomaya.com),
 * SMTP_PASS (contraseña de aplicación), opcionales SMTP_FROM (notificaciones@gpomaya.com) y APP_URL.
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.16";
import { absoluteLink, eventOf, renderEmail } from "./template.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const env = (k: string) => (Deno.env.get(k) ?? "").trim().replace(/^["']|["']$/g, "");
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const MAX_ATTEMPTS = 3;
const BATCH = 40;

function transport() {
  const user = env("SMTP_USER");
  const pass = env("SMTP_PASS").replace(/\s+/g, "");
  if (!user || !pass) throw new Error("Faltan los secretos SMTP_USER y SMTP_PASS.");
  return nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
}
const from = () => `MAYA <${env("SMTP_FROM") || "notificaciones@gpomaya.com"}>`;
const appUrl = () => env("APP_URL") || "http://localhost:3000";

type Row = { id: string; user_id: string; kind: string; title: string; body: string | null; link: string | null; email_attempts: number; created_at: string };

async function processQueue() {
  const { data: rows, error } = await admin
    .from("notifications")
    .select("id, user_id, kind, title, body, link, email_attempts, created_at")
    .eq("email_status", "pendiente")
    .order("created_at")
    .limit(BATCH);
  if (error) throw error;
  if (!rows?.length) return { sent: 0, skipped: 0, failed: 0 };

  const { data: settings } = await admin.from("notification_settings").select("event, email_enabled");
  const enabled = new Set((settings ?? []).filter((s) => s.email_enabled).map((s) => s.event as string));
  const ids = [...new Set((rows as Row[]).map((r) => r.user_id))];
  const { data: people } = await admin.from("profiles").select("id, email, full_name, is_active").in("id", ids);
  const person = new Map((people ?? []).map((p) => [p.id as string, p]));

  let sent = 0, skipped = 0, failed = 0;
  let mailer: ReturnType<typeof transport> | null = null;
  const dayAgo = Date.now() - 24 * 3600_000;

  for (const n of rows as Row[]) {
    const p = person.get(n.user_id);
    // Solo campanita: tipo sin correo, persona inactiva o aviso de hace más de un día.
    if (!enabled.has(eventOf(n)) || !p?.email || /\.local$/i.test(p.email) || !p.is_active || new Date(n.created_at).getTime() < dayAgo) {
      await admin.from("notifications").update({ email_status: "omitido" }).eq("id", n.id);
      skipped++;
      continue;
    }
    try {
      mailer ??= transport();
      const mail = renderEmail({ name: p.full_name ?? "", title: n.title, body: n.body ?? "", href: absoluteLink(appUrl(), n.link) });
      await mailer.sendMail({ from: from(), to: p.email, subject: mail.subject, html: mail.html, text: mail.text });
      await admin.from("notifications").update({ email_status: "enviado", email_sent_at: new Date().toISOString(), email_error: null }).eq("id", n.id);
      sent++;
    } catch (e) {
      const attempts = n.email_attempts + 1;
      await admin
        .from("notifications")
        .update({ email_attempts: attempts, email_error: String((e as Error)?.message ?? e).slice(0, 300), email_status: attempts >= MAX_ATTEMPTS ? "fallido" : "pendiente" })
        .eq("id", n.id);
      failed++;
    }
  }
  return { sent, skipped, failed };
}

async function isAdmin(userId: string): Promise<boolean> {
  const { data: profile } = await admin.from("profiles").select("is_active").eq("id", userId).maybeSingle();
  if (!profile?.is_active) return false;
  const { data: roles } = await admin.from("user_roles").select("role_id").eq("user_id", userId);
  const roleIds = (roles ?? []).map((r) => r.role_id);
  if (!roleIds.length) return false;
  const { count } = await admin.from("role_permissions").select("role_id", { count: "exact", head: true }).in("role_id", roleIds).eq("permission_code", "admin.users.manage");
  return (count ?? 0) > 0;
}

async function sendTest(req: Request) {
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const { data: u } = await userClient.auth.getUser();
  if (!u.user) return json({ error: "Sesión inválida." }, 401);
  if (!(await isAdmin(u.user.id))) return json({ error: "Solo administración puede mandar la prueba." }, 403);
  const { data: p } = await admin.from("profiles").select("email, full_name").eq("id", u.user.id).maybeSingle();
  if (!p?.email) return json({ error: "Tu usuario no tiene correo." }, 400);
  try {
    const mail = renderEmail({
      name: p.full_name ?? "",
      title: "Correo de prueba de MAYA Systems",
      body: "Si lees esto, los avisos por correo funcionan.\nLlegan desde notificaciones@gpomaya.com.",
      href: absoluteLink(appUrl(), "/admin/notificaciones"),
    });
    await transport().sendMail({ from: from(), to: p.email, subject: mail.subject, html: mail.html, text: mail.text });
    return json({ ok: true, to: p.email });
  } catch (e) {
    return json({ error: `No se pudo enviar: ${String((e as Error)?.message ?? e).slice(0, 200)}` }, 502);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === "test") return await sendTest(req);
    const key = (req.headers.get("x-cron-key") ?? "").trim();
    const { data: ok } = await admin.rpc("avisos_check_key", { p_key: key });
    if (!ok) return json({ error: "No autorizado" }, 401);
    return json(await processQueue());
  } catch (e) {
    console.error("enviar-avisos:", (e as Error)?.message ?? e);
    return json({ error: "Error inesperado" }, 500);
  }
});
