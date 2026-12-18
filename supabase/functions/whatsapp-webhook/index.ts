// Edge Function: whatsapp-webhook (Supabase · Deno)
// Recibe los mensajes de WhatsApp Cloud API, los guarda, pregunta perfil y ciudad, y registra una
// solicitud (whatsapp_requests) que el administrador asigna. No comparte números ni crea leads (ADR-017).
// docs/12 §4: el mensaje entrante se guarda antes de procesarse; idempotente por wamid.
//
// Secretos requeridos (Supabase → Edge Functions → Secrets):
//   WHATSAPP_TOKEN         token permanente del usuario del sistema (whatsapp_business_messaging)
//   META_APP_SECRET        clave secreta de la app MAYA DEVELOPERS (firma X-Hub-Signature-256)
//   WHATSAPP_VERIFY_TOKEN  texto libre para verificar el webhook en Meta
// Opcional: GRAPH_API_VERSION (por omisión v25.0)
// Asistente de IA (ADR-047): ANTHROPIC_API_KEY. Solo contesta si está encendido en Administración → WhatsApp →
// Asistente IA (y, con «solo número de prueba», únicamente ahí). Si no puede, contesta el menú de siempre.
// Coexistencia (número real en la app de WhatsApp Business y en la API): también recibe los campos
// smb_message_echoes, smb_app_state_sync, history y account_update (ver coexistence.ts). Esos se guardan
// sin pasar por el bot; si el administrador contesta desde el celular, el bot se calla en esa conversación.

import { createClient } from "npm:@supabase/supabase-js@2";
import {
  OPTION_ID_PREFIX,
  PAUSE_DAYS,
  REGION_DESCRIPTIONS,
  REGION_ROW_PREFIX,
  answersSummary,
  decide,
  isWithinHours,
  menuMode,
  normalizeText,
  recordAnswer,
  resolveMessages,
  resolveOptions,
  waIdToE164,
  type BotMessageRow,
  type BotFlow,
  type BotMessages,
  type BotStep,
  type BusinessHours,
  type Decision,
  type Inbound,
  type MenuOption,
  type MenuOptionRow,
  type PendingRequest,
  type RegionAlias,
  type RegionOption,
} from "./flow.ts";
import {
  HISTORY_DECLINED_CODE,
  historyFinished,
  parseAccountUpdate,
  parseEchoes,
  parseHistory,
  parseStateSync,
  pauseAfterHumanReply,
  type Json,
  type SimpleMessage,
} from "./coexistence.ts";
import { describeRich, downloadInboundMedia, inboundMediaFields } from "./media.ts";
import { type LiveConversation, loadLiveConfig, processWithAi } from "./live-ai.ts";
import { parseReferral } from "../whatsapp-agent/context.ts";
import { findTeamMember, type TeamPhone } from "./team.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

// Los secretos se leen en cada petición (y sin espacios) para tomar cambios sin redesplegar.
const env = (k: string) => (Deno.env.get(k) ?? "").trim().replace(/^["']|["']$/g, "");
const graph = () => `https://graph.facebook.com/${env("GRAPH_API_VERSION") || "v25.0"}`;

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

// ---------------------------------------------------------------------------
// Tipos mínimos del payload de Meta
// ---------------------------------------------------------------------------
type MetaMessage = {
  id: string;
  from: string;
  timestamp?: string;
  type: string;
  text?: { body: string };
  button?: { payload: string; text: string };
  interactive?: {
    type: string;
    button_reply?: { id: string; title: string };
    list_reply?: { id: string; title: string };
  };
  image?: { id: string; mime_type?: string; caption?: string };
  /** Anuncio de Meta (Click-to-WhatsApp): llega en el primer mensaje después del clic. */
  referral?: Record<string, unknown>;
};
type MetaStatus = { id: string; status: string; errors?: { title?: string; message?: string }[] };
type MetaValue = {
  metadata?: { phone_number_id?: string };
  contacts?: { wa_id: string; profile?: { name?: string } }[];
  messages?: MetaMessage[];
  statuses?: MetaStatus[];
};
type MetaBody = { object?: string; entry?: { id?: string; changes?: { field: string; value: MetaValue }[] }[] };

type Stored = {
  conversationId: string;
  messageId: string;
  channelId: string;
  isTest: boolean;
  phoneNumberId: string;
  identityId: string;
  waId: string;
  name: string | null;
  inbound: Inbound;
  raw: MetaMessage;
};

type RoutingContact = {
  id: string;
  kind: string;
  label: string;
  contact_name: string;
  whatsapp_e164: string | null;
  profile_id: string | null;
};

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
Deno.serve(async (req) => {
  const url = new URL(req.url);

  if (req.method === "GET") {
    const ok =
      url.searchParams.get("hub.mode") === "subscribe" &&
      env("WHATSAPP_VERIFY_TOKEN") !== "" &&
      (url.searchParams.get("hub.verify_token") ?? "").trim() === env("WHATSAPP_VERIFY_TOKEN");
    if (!ok) {
      console.warn("whatsapp-webhook: verificación rechazada", {
        modo: url.searchParams.get("hub.mode"),
        secretoConfigurado: env("WHATSAPP_VERIFY_TOKEN") !== "",
        largoSecreto: env("WHATSAPP_VERIFY_TOKEN").length,
        largoRecibido: (url.searchParams.get("hub.verify_token") ?? "").length,
      });
    }
    return ok
      ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 })
      : new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  if (!env("META_APP_SECRET")) {
    console.error("whatsapp-webhook: falta META_APP_SECRET");
    return new Response("Not configured", { status: 500 });
  }
  const raw = await req.text();
  if (!(await validSignature(raw, req.headers.get("x-hub-signature-256")))) {
    console.warn("whatsapp-webhook: firma inválida (revisa META_APP_SECRET)");
    return new Response("Invalid signature", { status: 401 });
  }

  let body: MetaBody;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  // 1) Guardar todo antes de responder. Si falla, Meta reintenta (500).
  let stored: Stored[];
  try {
    stored = await storeAll(body);
  } catch (e) {
    console.error("whatsapp-webhook: error al guardar", e);
    return new Response("Store failed", { status: 500 });
  }

  // 2) Procesar en segundo plano para contestar a Meta de inmediato.
  const work = (async () => {
    for (const item of stored) {
      try {
        await processMessage(item);
      } catch (e) {
        console.error("whatsapp-webhook: error al procesar", item.messageId, e);
        await db.from("messages").update({ error: String(e).slice(0, 500) }).eq("id", item.messageId);
      }
    }
  })();
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
  else await work;

  return new Response("ok", { status: 200 });
});

async function validSignature(raw: string, header: string | null): Promise<boolean> {
  if (!header?.startsWith("sha256=")) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(env("META_APP_SECRET")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(raw)));
  const expected = Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
  const got = header.slice("sha256=".length);
  if (got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// 1) Guardado (idempotente)
// ---------------------------------------------------------------------------
async function storeAll(body: MetaBody): Promise<Stored[]> {
  const out: Stored[] = [];
  if (body.object !== "whatsapp_business_account") return out;

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      // Coexistencia: ecos, contactos, historial y avisos de la cuenta. Se guardan; el bot no los procesa.
      if (change.field !== "messages") {
        await storeCoexistence(change.field, change.value as unknown as Json, entry.id ?? null);
        continue;
      }
      const value = change.value;
      const phoneNumberId = value.metadata?.phone_number_id;
      if (!phoneNumberId) continue;

      for (const s of value.statuses ?? []) {
        await db
          .from("messages")
          .update({ status: s.status, error: s.errors?.[0]?.message ?? s.errors?.[0]?.title ?? null })
          .eq("external_id", s.id);
      }

      if (!value.messages?.length) continue;
      const { data: channel } = await db
        .from("channels")
        .select("id, is_test")
        .eq("kind", "whatsapp")
        .eq("external_id", phoneNumberId)
        .eq("is_active", true)
        .maybeSingle();
      if (!channel) {
        console.warn("whatsapp-webhook: canal no registrado", phoneNumberId);
        continue;
      }

      for (const m of value.messages) {
        const name = value.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? null;
        const item = await storeInbound(channel.id, channel.is_test, phoneNumberId, m, name);
        if (item) out.push(item);
      }
    }
  }
  return out;
}

async function storeInbound(channelId: string, isTest: boolean, phoneNumberId: string, m: MetaMessage, name: string | null): Promise<Stored | null> {
  const { data: identity, error: idErr } = await db
    .from("channel_identities")
    .upsert({ kind: "whatsapp", external_id: m.from, display_name: name }, { onConflict: "kind,external_id" })
    .select("id")
    .single();
  if (idErr) throw idErr;

  let { data: conv } = await db
    .from("conversations")
    .select("id")
    .eq("channel_id", channelId)
    .eq("identity_id", identity.id)
    .maybeSingle();
  if (!conv) {
    const { data: created, error } = await db
      .from("conversations")
      .upsert({ channel_id: channelId, identity_id: identity.id }, { onConflict: "channel_id,identity_id" })
      .select("id")
      .single();
    if (error) throw error;
    conv = created;
  }

  const inbound = parseInbound(m);
  const { data: msg, error: msgErr } = await db
    .from("messages")
    .insert({
      conversation_id: conv.id,
      direction: "in",
      author: "customer",
      msg_type: m.type,
      body: describeRich(m as unknown as Json) ?? describeInbound(inbound, m),
      payload: m,
      external_id: m.id,
      status: "received",
      ...inboundMediaFields(m as unknown as Json),
    })
    .select("id")
    .single();
  if (msgErr) {
    if (msgErr.code === "23505") return null; // ya recibido (reintento de Meta)
    throw msgErr;
  }

  // Archivo del cliente (foto, PDF, audio, video, sticker): se guarda en el bucket privado sin frenar al bot.
  const media = inboundMediaFields(m as unknown as Json);
  if (media.media_id) {
    const job = downloadInboundMedia(db, {
      graphBase: graph(), token: env("WHATSAPP_TOKEN"), messageRowId: msg.id, conversationId: conv.id,
      mediaId: String(media.media_id), mime: (media.media_mime as string | null) ?? null, filename: (media.media_filename as string | null) ?? null,
    });
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(job);
    else await job;
  }

  const at = m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date();
  await db
    .from("conversations")
    .update({ last_inbound_at: at.toISOString(), window_expires_at: new Date(at.getTime() + 24 * 3600_000).toISOString() })
    .eq("id", conv.id);

  // Anuncio de origen: se guarda solo la primera vez (Meta lo manda en el primer mensaje tras el clic).
  const ad = parseReferral(m.referral);
  if (ad) await db.from("conversations").update({ ad_referral: { ...ad, captured_at: new Date().toISOString() } }).eq("id", conv.id).is("ad_referral", null);

  return { conversationId: conv.id, messageId: msg.id, channelId, isTest, phoneNumberId, identityId: identity.id, waId: m.from, name, inbound, raw: m };
}

// ---------------------------------------------------------------------------
// 1b) Coexistencia (docs/12 · número real en la app de WhatsApp Business y en la API)
// ---------------------------------------------------------------------------
type CoexChannel = { id: string; display_phone: string | null; contacts_synced_count: number; history_imported_count: number };

async function findCoexChannel(value: Json, wabaId: string | null): Promise<CoexChannel | null> {
  const fields = "id, display_phone, contacts_synced_count, history_imported_count";
  const phoneNumberId = (value.metadata as { phone_number_id?: string } | undefined)?.phone_number_id;
  if (phoneNumberId) {
    const { data } = await db.from("channels").select(fields).eq("kind", "whatsapp").eq("external_id", phoneNumberId).maybeSingle();
    if (data) return data;
  }
  if (wabaId) {
    const { data } = await db.from("channels").select(fields).eq("kind", "whatsapp").eq("waba_id", wabaId).eq("coexistence", true).limit(1).maybeSingle();
    if (data) return data;
  }
  return null;
}

async function storeCoexistence(field: string, value: Json, wabaId: string | null) {
  if (!["smb_message_echoes", "smb_app_state_sync", "history", "account_update"].includes(field)) return;
  const channel = await findCoexChannel(value, wabaId);
  if (!channel) {
    console.warn("whatsapp-webhook: aviso de coexistencia sin canal registrado", field, wabaId);
    return;
  }

  if (field === "account_update") {
    const ev = parseAccountUpdate(value);
    if (ev.connected === null) return;
    await db.from("channels").update(
      ev.connected
        ? { connection_status: "connected", disconnected_at: null, disconnect_reason: null, is_active: true }
        : { connection_status: "disconnected", disconnected_at: new Date().toISOString(), disconnect_reason: [ev.event, ev.reason].filter(Boolean).join(" · ") },
    ).eq("id", channel.id);
    if (!ev.connected) {
      await notifyAdmins(
        "WhatsApp se desconectó del sistema",
        `Meta avisó ${ev.event}${ev.reason ? ` (${ev.reason})` : ""}. El número sigue en el celular, pero el bot ya no recibe mensajes. Revisa Administración → WhatsApp → Conexión.`,
      );
    }
    return;
  }

  if (field === "smb_app_state_sync") {
    const contacts = parseStateSync(value);
    for (const c of contacts) {
      if (c.action === "remove") {
        await db.from("channel_identities").update({ address_book_name: null }).eq("kind", "whatsapp").eq("external_id", c.waId);
      } else {
        await db.from("channel_identities").upsert(
          { kind: "whatsapp", external_id: c.waId, address_book_name: c.name },
          { onConflict: "kind,external_id" },
        );
      }
    }
    await db.from("channels").update({
      contacts_sync_status: "done",
      contacts_synced_count: channel.contacts_synced_count + contacts.filter((c) => c.action === "add").length,
    }).eq("id", channel.id);
    return;
  }

  const settings = await db.from("bot_settings").select("pause_days").eq("id", 1).maybeSingle();
  const pauseDays = settings.data?.pause_days ?? PAUSE_DAYS;

  if (field === "smb_message_echoes") {
    // Contestaste desde el celular: se guarda en la bandeja y el bot se calla en esa conversación.
    for (const m of parseEchoes(value)) {
      const convId = await ensureConversation(channel.id, m.customerWaId);
      const inserted = await insertSimple(convId, m, "business_app");
      if (!inserted) continue;
      await db.from("conversations").update({
        status: "human",
        bot_paused_until: pauseAfterHumanReply(new Date(), pauseDays).toISOString(),
      }).eq("id", convId);
    }
    return;
  }

  // history
  const businessDigits = (channel.display_phone ?? "").replace(/\D/g, "");
  let imported = 0;
  for (const chunk of parseHistory(value, businessDigits)) {
    if (chunk.errorCode !== null) {
      const declined = chunk.errorCode === HISTORY_DECLINED_CODE;
      await db.from("channels").update({
        history_sync_status: declined ? "declined" : "failed",
        last_error: declined ? null : `Historial: ${chunk.errorText ?? chunk.errorCode}`,
      }).eq("id", channel.id);
      continue;
    }
    const lastByConv = new Map<string, Date>();
    for (const m of chunk.messages) {
      const convId = await ensureConversation(channel.id, m.customerWaId);
      if (await insertSimple(convId, m, m.direction === "out" ? "business_app" : "customer")) imported++;
      const prev = lastByConv.get(convId);
      if (!prev || m.at > prev) lastByConv.set(convId, m.at);
    }
    // Clientes con plática previa: el bot no los recibe con el menú mientras dure la pausa desde su último mensaje.
    for (const [convId, last] of lastByConv) {
      const until = pauseAfterHumanReply(last, pauseDays);
      if (until > new Date()) {
        await db.from("conversations").update({ status: "human", bot_paused_until: until.toISOString() }).eq("id", convId).eq("status", "bot");
      }
    }
    await db.from("channels").update({
      history_sync_status: historyFinished(chunk) ? "done" : "receiving",
      history_progress: chunk.progress,
      history_imported_count: channel.history_imported_count + imported,
    }).eq("id", channel.id);
    channel.history_imported_count += imported;
    imported = 0;
  }
}

const convCache = new Map<string, string>();
async function ensureConversation(channelId: string, waId: string): Promise<string> {
  const key = `${channelId}:${waId}`;
  const cached = convCache.get(key);
  if (cached) return cached;
  const { data: identity, error } = await db
    .from("channel_identities")
    .upsert({ kind: "whatsapp", external_id: waId }, { onConflict: "kind,external_id", ignoreDuplicates: false })
    .select("id")
    .single();
  if (error) throw error;
  const { data: conv, error: convErr } = await db
    .from("conversations")
    .upsert({ channel_id: channelId, identity_id: identity.id }, { onConflict: "channel_id,identity_id", ignoreDuplicates: false })
    .select("id")
    .single();
  if (convErr) throw convErr;
  if (convCache.size > 5000) convCache.clear();
  convCache.set(key, conv.id);
  return conv.id;
}

/** Guarda un mensaje de coexistencia; false si ya existía (reintento de Meta). No pasa por el bot. */
async function insertSimple(conversationId: string, m: SimpleMessage, author: "customer" | "business_app"): Promise<boolean> {
  const { error } = await db.from("messages").insert({
    conversation_id: conversationId,
    direction: m.direction,
    author,
    msg_type: m.type,
    body: m.body,
    payload: m.raw,
    external_id: m.id,
    status: m.status ?? (m.direction === "in" ? "received" : "sent"),
    processed_at: new Date().toISOString(),
    created_at: m.at.toISOString(),
  });
  if (error) {
    if (error.code === "23505") return false;
    throw error;
  }
  return true;
}

/** Aviso en la campana para quienes administran WhatsApp y el bot (crm.whatsapp.manage). */
async function notifyAdmins(title: string, body: string) {
  const { data: perms } = await db.from("role_permissions").select("role_id").eq("permission_code", "crm.whatsapp.manage");
  const roleIds = (perms ?? []).map((r) => r.role_id);
  if (!roleIds.length) return;
  const { data: links } = await db.from("user_roles").select("user_id").in("role_id", roleIds);
  const candidates = [...new Set((links ?? []).map((u) => u.user_id as string))];
  if (!candidates.length) return;
  const { data: active } = await db.from("profiles").select("id").in("id", candidates).eq("is_active", true);
  const ids = (active ?? []).map((p) => p.id as string);
  if (!ids.length) return;
  await db.from("notifications").insert(ids.map((user_id) => ({ user_id, kind: "sistema", title, body, link: "/whatsapp/conexion" })));
}

function parseInbound(m: MetaMessage): Inbound {
  if (m.type === "text" && m.text) return { kind: "text", text: m.text.body };
  if (m.type === "interactive" && m.interactive?.button_reply) return { kind: "button", ...m.interactive.button_reply };
  if (m.type === "interactive" && m.interactive?.list_reply) return { kind: "list", ...m.interactive.list_reply };
  if (m.type === "button" && m.button) return { kind: "button", id: m.button.payload, title: m.button.text };
  return { kind: "other", label: m.type };
}

function describeInbound(i: Inbound, m?: MetaMessage): string {
  if (m?.type === "image") return m.image?.caption ? `[imagen] ${m.image.caption.slice(0, 1000)}` : "[imagen]";
  if (i.kind === "text") return i.text;
  if (i.kind === "other") return `[${i.label}]`;
  return i.title;
}

// ---------------------------------------------------------------------------
// 2) Procesamiento
// ---------------------------------------------------------------------------
type BotSettings = { timezone: string; hours_enabled: boolean; hours: BusinessHours; pause_days: number };
type Ctx = { messages: BotMessages; settings: BotSettings; regions: RegionOption[]; options: MenuOption[] };
type ConversationRow = { id: string; status: string; location_text: string | null; menu_option_id: string | null; bot_flow?: unknown };

async function processMessage(item: Stored) {
  const [{ data: conv, error }, { data: aliasRows }, { data: regionRows }, { data: msgRows }, { data: settingsRow }, { data: optionRows }] = await Promise.all([
    db.from("conversations").select("*").eq("id", item.conversationId).single(),
    db.from("region_states").select("normalized_name, region_id"),
    db.from("sales_regions").select("id, name").order("name"),
    db.from("bot_messages").select("key, body, buttons, list_button, is_active"),
    db.from("bot_settings").select("timezone, hours_enabled, hours, pause_days").eq("id", 1).maybeSingle(),
    db.from("bot_menu_options").select("id, title, description, action, reply, routing_contact_id, keywords, questions, is_active").order("position"),
  ]);
  if (error) throw error;

  const aliases: RegionAlias[] = (aliasRows ?? []).map((r) => ({ normalized: r.normalized_name, regionId: r.region_id }));
  const ctx: Ctx = {
    regions: (regionRows ?? []).map((r) => ({ id: r.id, name: r.name })),
    messages: resolveMessages(msgRows as BotMessageRow[] | null),
    options: resolveOptions(optionRows as MenuOptionRow[] | null),
    settings: {
      timezone: settingsRow?.timezone ?? "America/Mexico_City",
      hours_enabled: settingsRow?.hours_enabled ?? false,
      hours: (settingsRow?.hours ?? {}) as BusinessHours,
      pause_days: settingsRow?.pause_days ?? PAUSE_DAYS,
    },
  };

  // Solo en el número de prueba: "reiniciar" vuelve a empezar la conversación.
  const state = { step: conv.bot_step as BotStep, pausedUntil: conv.bot_paused_until ? new Date(conv.bot_paused_until) : null };
  if (item.isTest && item.inbound.kind === "text" && normalizeText(item.inbound.text) === "reiniciar") {
    await updateConversation(conv.id, { status: "bot", bot_step: "start", intent: null, menu_option_id: null, bot_paused_until: null, bot_flow: null });
    state.step = "start";
    state.pausedUntil = null;
    conv.status = "bot";
  }

  // Si una persona tomó la conversación, el bot no interviene (mientras dure la pausa;
  // sin fecha de pausa, hasta que alguien la regrese al bot).
  const humanActive = conv.status === "human" && (!state.pausedUntil || state.pausedUntil > new Date());
  if (humanActive || conv.status === "closed") return markProcessed(item);

  // Si escribe alguien del equipo de MAYA, nadie automático contesta: pasa a la Bandeja (ADR-122).
  const teamMember = await teamMemberName(item.waId);
  if (teamMember) {
    await updateConversation(conv.id, {
      status: "human",
      needs_human: true,
      human_reason: `Escribió alguien del equipo de MAYA (${teamMember}); el bot no contesta`.slice(0, 300),
      bot_paused_until: null,
    });
    await notifyTeamChat(teamMember, describeInbound(item.inbound, item.raw));
    return markProcessed(item);
  }

  // Asistente de IA (ADR-047): si está encendido, contesta él; si no puede (tope de gasto, falla), sigue el menú.
  // Lo que escriba un número de prueba como «reiniciar» ya se atendió arriba.
  const ai = await loadLiveConfig(db, item.isTest);
  if (ai && (item.inbound.kind === "text" || item.raw.type === "image")) {
    const liveConv = conv as unknown as LiveConversation;
    // Pasada la pausa tras registrarse, la conversación puede volver a registrarse.
    if (conv.status === "routed" && (!state.pausedUntil || state.pausedUntil <= new Date()) && liveConv.ai_state && typeof liveConv.ai_state === "object") {
      liveConv.ai_state = { ...(liveConv.ai_state as Record<string, unknown>), outcome: undefined };
    }
    const handled = await processWithAi(
      { conversationId: item.conversationId, messageId: item.messageId, isTest: item.isTest, phoneNumberId: item.phoneNumberId, waId: item.waId, name: item.name, raw: item.raw },
      liveConv,
      ai,
      {
        db,
        graph,
        token: () => env("WHATSAPP_TOKEN"),
        sendText: async (text, author) => (await send(item, { type: "text", text: { body: text, preview_url: false } }, text, author)),
        aliases,
        pauseDays: ctx.settings.pause_days,
        timezone: ctx.settings.timezone,
      },
    );
    if (handled) return markProcessed(item);
  }

  const decision = decide(state, item.inbound, aliases, ctx.regions, ctx.options);
  await execute(item, conv, decision, ctx);
  await markProcessed(item);
}

/** Nombre de la persona del equipo si el número es de un responsable o de un usuario activo. */
async function teamMemberName(waId: string): Promise<string | null> {
  const [{ data: contacts }, { data: people }] = await Promise.all([
    db.from("routing_contacts").select("contact_name, label, whatsapp_e164").eq("is_active", true).not("whatsapp_e164", "is", null),
    db.from("profiles").select("full_name, phone_e164").eq("is_active", true).not("phone_e164", "is", null),
  ]);
  const team: TeamPhone[] = [
    ...(contacts ?? []).map((c) => ({ name: String(c.contact_name ?? c.label ?? "Equipo"), phone: c.whatsapp_e164 as string | null })),
    ...(people ?? []).map((p) => ({ name: String(p.full_name ?? "Equipo"), phone: p.phone_e164 as string | null })),
  ];
  return findTeamMember(waId, team);
}

async function notifyTeamChat(name: string, preview: string) {
  const { data: perms } = await db.from("role_permissions").select("role_id").eq("permission_code", "crm.inbox.manage");
  const roleIds = (perms ?? []).map((r) => r.role_id);
  if (!roleIds.length) return;
  const { data: links } = await db.from("user_roles").select("user_id").in("role_id", roleIds);
  const candidates = [...new Set((links ?? []).map((u) => u.user_id as string))];
  if (!candidates.length) return;
  const { data: active } = await db.from("profiles").select("id").in("id", candidates).eq("is_active", true);
  const ids = (active ?? []).map((p) => p.id as string);
  if (!ids.length) return;
  const body = `${name}: ${preview}`.slice(0, 500);
  await db.from("notifications").insert(ids.map((user_id) => ({ user_id, kind: "sistema", title: "WhatsApp: te escribió alguien del equipo", body, link: "/whatsapp" })));
}

async function markProcessed(item: Stored) {
  await db.from("messages").update({ processed_at: new Date().toISOString() }).eq("id", item.messageId);
}

async function execute(item: Stored, conv: ConversationRow, d: Decision, ctx: Ctx) {
  const m = ctx.messages;
  switch (d.type) {
    case "ignore":
      return;

    case "send_menu": {
      await sendMenu(item, ctx, d.retry ? m.menu_repetir.body : m.bienvenida.body);
      await updateConversation(conv.id, { status: "bot", bot_step: d.nextStep, bot_paused_until: null });
      return;
    }

    case "option": {
      const o = d.option;
      const optionId = o.id.startsWith("default-") ? null : o.id;
      if (o.action === "ubicacion") {
        await sendText(item, o.reply);
        await updateConversation(conv.id, { status: "bot", bot_step: "awaiting_location", menu_option_id: optionId });
        return;
      }
      if (o.action === "mensaje") {
        // Solo información: el menú anterior sigue disponible.
        await sendText(item, o.reply);
        await updateConversation(conv.id, { status: "bot", bot_step: "awaiting_intent", menu_option_id: optionId });
        await logAssignment(conv.id, null, "mensaje", `Opción «${o.title}»`);
        return;
      }
      if (o.action === "chat") {
        await closeWithRequest(item, conv, ctx, {
          kind: "chat",
          text: o.reply,
          profile: o.title,
          menuOptionId: optionId,
          reason: `Opción «${o.title}»`,
          human: true,
        });
        return;
      }
      // registro: para un área o responsable fijo (p. ej. Compras). No se comparte ningún número.
      const rc = o.routingContactId ? await findContactById(o.routingContactId) : await findComprasContact();
      await closeOrAsk(item, conv, ctx, o, {
        kind: "area",
        text: o.reply,
        profile: o.title,
        menuOptionId: optionId,
        regionId: null,
        locationText: null,
        suggestedId: rc?.id ?? null,
        reason: `Opción «${o.title}»`,
      });
      return;
    }

    case "ask_region":
      await send(item, {
        type: "interactive",
        interactive: {
          type: "list",
          body: { text: m.pedir_region.body },
          action: {
            button: m.pedir_region.listButton ?? "Ver regiones",
            sections: [{
              title: "Regiones",
              rows: ctx.regions.map((r) => ({
                id: `${REGION_ROW_PREFIX}${r.id}`,
                title: r.name.slice(0, 24),
                description: (REGION_DESCRIPTIONS[r.name] ?? "").slice(0, 72),
              })),
            }],
          },
        },
      }, m.pedir_region.body);
      await updateConversation(conv.id, { bot_step: d.nextStep, location_text: d.locationText });
      return;

    case "register_prospect": {
      // Prospecto: se registra con el vendedor sugerido por región; el administrador lo asigna.
      const rc = d.regionId ? await findRegionContact(d.regionId) : null;
      const option = ctx.options.find((o) => o.id === conv.menu_option_id) ?? null;
      await closeOrAsk(item, conv, ctx, option, {
        kind: "prospecto",
        text: m.registro_prospecto.body,
        profile: option?.title ?? null,
        menuOptionId: conv.menu_option_id,
        regionId: d.regionId ?? null,
        locationText: d.locationText ?? conv.location_text ?? null,
        suggestedId: rc?.id ?? null,
        reason: d.reason,
      });
      return;
    }

    case "answer": {
      const flow = parseFlow(conv.bot_flow);
      if (!flow) {
        // Sin preguntas pendientes (p. ej. se editó el menú): se vuelve a ofrecer el menú.
        await sendMenu(item, ctx, m.menu_repetir.body);
        await updateConversation(conv.id, { status: "bot", bot_step: "awaiting_intent", bot_flow: null });
        return;
      }
      const { flow: updated, next } = recordAnswer(flow, d.text);
      if (next) {
        await sendText(item, next.text);
        await updateConversation(conv.id, { bot_flow: updated });
        return;
      }
      await closePending(item, conv, ctx, updated);
      return;
    }

    case "handoff":
      await closeWithRequest(item, conv, ctx, {
        kind: "chat",
        text: m.atencion_en_chat.body,
        profile: null,
        menuOptionId: conv.menu_option_id,
        locationText: d.locationText ?? null,
        reason: d.reason,
        human: true,
      });
      return;
  }
}

/** Si la opción tiene preguntas, hace la primera y espera; si no, registra la solicitud de una vez. */
async function closeOrAsk(item: Stored, conv: ConversationRow, ctx: Ctx, option: MenuOption | null, pending: PendingRequest) {
  const questions = option?.questions ?? [];
  if (questions.length === 0) return closePending(item, conv, ctx, { pending, questions: [], answers: {} });
  const flow: BotFlow = { pending, questions, answers: {} };
  await sendText(item, questions[0].text);
  await updateConversation(conv.id, {
    status: "bot",
    bot_step: "awaiting_answer",
    bot_flow: flow,
    menu_option_id: pending.menuOptionId,
    location_text: pending.locationText ?? conv.location_text ?? null,
    bot_paused_until: null,
  });
}

async function closePending(item: Stored, conv: ConversationRow, ctx: Ctx, flow: BotFlow) {
  const p = flow.pending;
  const suggested = p.suggestedId ? await findContactById(p.suggestedId) : null;
  const data = Object.fromEntries(Object.entries(flow.answers).filter(([, v]) => v && v !== "—"));
  await closeWithRequest(item, conv, ctx, {
    kind: p.kind,
    text: p.text,
    profile: p.profile,
    menuOptionId: p.menuOptionId,
    regionId: p.regionId,
    locationText: p.locationText,
    suggested,
    reason: p.reason,
    data,
    summary: answersSummary(flow) || null,
  });
}

/** bot_flow guardado en la conversación → BotFlow, o null si no es válido. */
function parseFlow(raw: unknown): BotFlow | null {
  const f = raw as BotFlow | null;
  if (!f || typeof f !== "object" || !f.pending || !Array.isArray(f.questions) || typeof f.answers !== "object" || !f.answers) return null;
  if (f.pending.kind !== "prospecto" && f.pending.kind !== "area") return null;
  return f;
}

/** Menú de bienvenida: hasta 3 opciones como botones; de 4 a 10, como lista. */
async function sendMenu(item: Stored, ctx: Ctx, body: string) {
  const opts = ctx.options;
  if (menuMode(opts.length) === "buttons") {
    await send(item, {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: body },
        action: { buttons: opts.map((o) => ({ type: "reply", reply: { id: `${OPTION_ID_PREFIX}${o.id}`, title: o.title.slice(0, 20) } })) },
      },
    }, body);
    return;
  }
  await send(item, {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: body },
      action: {
        button: (ctx.messages.bienvenida.listButton ?? "Ver opciones").slice(0, 20),
        sections: [{
          title: "Opciones",
          rows: opts.map((o) => ({
            id: `${OPTION_ID_PREFIX}${o.id}`,
            title: o.title.slice(0, 24),
            ...(o.description ? { description: o.description.slice(0, 72) } : {}),
          })),
        }],
      },
    },
  }, body);
}

type RequestInput = {
  kind: "prospecto" | "area" | "chat";
  text: string;
  profile: string | null;
  menuOptionId: string | null;
  regionId?: string | null;
  locationText?: string | null;
  suggested?: RoutingContact | null;
  reason: string;
  human?: boolean;
  /** Respuestas a las preguntas del menú (mismas claves que el asistente). */
  data?: Record<string, string>;
  summary?: string | null;
};

/**
 * Cierra la conversación del bot: envía el mensaje de cierre, registra la solicitud para que el
 * administrador la asigne y guarda silencio unos días. No comparte números de nadie.
 */
async function closeWithRequest(item: Stored, conv: ConversationRow, ctx: Ctx, r: RequestInput) {
  await sendText(item, r.text);
  await sendExtras(item, ctx, !r.human);

  const { error } = await db.from("whatsapp_requests").insert({
    conversation_id: conv.id,
    kind: r.kind,
    phone_e164: waIdToE164(item.waId),
    display_name: item.name,
    menu_option_id: r.menuOptionId,
    profile: r.profile,
    location_text: r.locationText ?? null,
    region_id: r.regionId ?? null,
    suggested_contact_id: r.suggested?.id ?? null,
    summary: r.summary ?? null,
    details: r.data && Object.keys(r.data).length ? { data: r.data } : null,
  });
  if (error) console.error("whatsapp-webhook: no se pudo registrar la solicitud", error);

  await updateConversation(conv.id, {
    status: r.human ? "human" : "routed",
    bot_step: "done",
    bot_flow: null,
    menu_option_id: r.menuOptionId,
    region_id: r.regionId ?? null,
    location_text: r.locationText ?? conv.location_text ?? null,
    routing_contact_id: r.suggested?.id ?? null,
    assigned_to: null,
    bot_paused_until: pauseUntil(ctx),
  });
  await logAssignment(conv.id, r.suggested ?? null, `solicitud_${r.kind}`, r.reason);
}

async function sendExtras(item: Stored, ctx: Ctx, closing: boolean) {
  const m = ctx.messages;
  if (m.fuera_de_horario.active && ctx.settings.hours_enabled && !isWithinHours(ctx.settings.hours, ctx.settings.timezone)) {
    await sendText(item, m.fuera_de_horario.body);
  }
  if (closing && m.despedida.active) await sendText(item, m.despedida.body);
}

function pauseUntil(ctx: Ctx) {
  return new Date(Date.now() + ctx.settings.pause_days * 86400_000).toISOString();
}

async function logAssignment(conversationId: string, rc: RoutingContact | null, rule: string, reason: string) {
  await db.from("assignment_log").insert({
    conversation_id: conversationId,
    routing_contact_id: rc?.id ?? null,
    assigned_to: null,
    rule,
    reason,
    actor: "bot",
  });
}

const CONTACT_FIELDS = "id, kind, label, contact_name, whatsapp_e164, profile_id";

async function findContactById(id: string): Promise<RoutingContact | null> {
  const { data } = await db.from("routing_contacts").select(CONTACT_FIELDS).eq("id", id).eq("is_active", true).maybeSingle();
  return data;
}

async function findComprasContact(): Promise<RoutingContact | null> {
  const { data } = await db.from("routing_contacts").select(CONTACT_FIELDS).eq("kind", "compras").eq("is_active", true).limit(1).maybeSingle();
  return data;
}

async function findRegionContact(regionId: string): Promise<RoutingContact | null> {
  const { data } = await db
    .from("routing_contacts")
    .select(CONTACT_FIELDS)
    .eq("kind", "region")
    .eq("region_id", regionId)
    .eq("is_active", true)
    .limit(1)
    .maybeSingle();
  return data;
}

async function updateConversation(id: string, patch: Record<string, unknown>) {
  const { error } = await db.from("conversations").update(patch).eq("id", id);
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Envío (Graph API) y registro del mensaje saliente
// ---------------------------------------------------------------------------
function sendText(item: Stored, text: string) {
  return send(item, { type: "text", text: { body: text, preview_url: false } }, text);
}

async function send(item: Stored, payload: Record<string, unknown> & { type: string }, logBody: string, author: "bot" | "agent_ai" = "bot"): Promise<boolean> {
  // Meta entrega wa_id de México como 521XXXXXXXXXX; se responde en formato 52XXXXXXXXXX.
  const to = waIdToE164(item.waId).replace("+", "");
  let ok = false;
  let wamid: string | null = null;
  let errText: string | null = null;
  try {
    const res = await fetch(`${graph()}/${item.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env("WHATSAPP_TOKEN")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, ...payload }),
    });
    const json = await res.json().catch(() => ({}));
    ok = res.ok;
    wamid = json?.messages?.[0]?.id ?? null;
    if (!ok) errText = JSON.stringify(json?.error ?? json).slice(0, 500);
  } catch (e) {
    errText = String(e).slice(0, 500);
  }
  await db.from("messages").insert({
    conversation_id: item.conversationId,
    direction: "out",
    author,
    msg_type: payload.type,
    body: logBody,
    payload,
    external_id: wamid,
    status: ok ? "sent" : "failed",
    error: errText,
  });
  if (!ok) console.error("whatsapp-webhook: fallo al enviar", errText);
  return ok;
}
