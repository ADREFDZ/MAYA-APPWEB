/**
 * Asistente de IA en WhatsApp en vivo (ADR-047). Lo llama el webhook cuando el asistente está encendido.
 *
 * Qué puede hacer, y nada más:
 *  - contestar a ESTA persona (el destinatario lo pone el servidor, nunca el modelo);
 *  - enviar un catálogo de la lista (el servidor traduce el código C1, C2… al archivo);
 *  - registrar una solicitud para que el administrador la asigne, avisar al asesor de un contacto conocido o
 *    pasar la conversación a una persona (avisos en la campana);
 *  - guardar los datos de la conversación y apuntar la pregunta que no supo contestar.
 * No lee ni escribe ninguna otra tabla con lo que diga el modelo, no crea leads ni asigna vendedores.
 *
 * Límites: tope de gasto diario, mensajes por minuto y por día por persona, agrupación de ráfagas, turnos máximos,
 * y «strikes»: tras varios intentos de manipulación o respuestas bloqueadas, la IA se apaga en esa conversación y
 * avisa al administrador.
 */
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type AgentEvent, type AgentState, type ChatTurn, type KnowledgeItem, runAgent } from "../whatsapp-agent/agent.ts";
import { claudeClient } from "../whatsapp-agent/claude.ts";
import { type AiConfig, type CatalogRow, type MessageRow, catalogOptions, historyFromMessages, pickKnownContact, startOfDayIso, toAgentContext } from "../whatsapp-agent/context.ts";
import { costUsd, overRate } from "../whatsapp-agent/guard.ts";
import { matchRegion, type RegionAlias, waIdToE164 } from "./flow.ts";
import { splitReply } from "./reply.ts";

export type LiveItem = {
  conversationId: string;
  messageId: string;
  isTest: boolean;
  phoneNumberId: string;
  waId: string;
  name: string | null;
  raw: { type: string; image?: { id: string; mime_type?: string; caption?: string } };
};
export type LiveConversation = { id: string; status: string; ai_state: unknown; ai_strikes: number; ai_blocked: boolean; ad_referral: unknown; bot_paused_until: string | null };
export type LiveDeps = {
  db: SupabaseClient;
  graph: () => string;
  token: () => string;
  sendText: (text: string, author: "agent_ai" | "bot") => Promise<boolean>;
  aliases: RegionAlias[];
  pauseDays: number;
  timezone: string;
};

const ADMIN_PERMS = ["crm.whatsapp.manage"];
const DEFAULT_BURST_WAIT_S = 10; // ajustable en bot_ai_settings.burst_wait_seconds (3 a 30)
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Carga la configuración del asistente; null si está apagado o no aplica a este número. */
export async function loadLiveConfig(db: SupabaseClient, isTest: boolean): Promise<AiConfig | null> {
  const { data } = await db.from("bot_ai_settings").select("*").eq("id", 1).maybeSingle();
  if (!data) return null;
  const cfg = data as unknown as AiConfig;
  if (!cfg.enabled) return null;
  if (cfg.test_only && !isTest) return null;
  return cfg;
}

/**
 * Atiende un mensaje con la IA. Devuelve false si no la pudo usar (tope de gasto, falla de Claude…) para que el
 * webhook conteste con el menú de siempre.
 */
export async function processWithAi(item: LiveItem, conv: LiveConversation, cfg: AiConfig, deps: LiveDeps): Promise<boolean> {
  const { db } = deps;
  if (conv.ai_blocked) return false;
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return false;

  // 1) Tope de gasto del día.
  const { data: spent } = await db.from("bot_ai_runs").select("cost_usd").eq("mode", "live").gte("created_at", startOfDayIso(deps.timezone)).limit(10000);
  const today = (spent ?? []).reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
  if (today >= Number(cfg.daily_budget_usd)) {
    await notifyOnce(db, "Asistente IA: se llegó al tope de gasto del día", `Hoy se gastaron ${today.toFixed(2)} USD de ${Number(cfg.daily_budget_usd).toFixed(2)}. Mientras tanto contesta el menú.`, "/whatsapp/asistente", deps.timezone);
    return false;
  }

  // 2) Ráfagas: si la persona mandó otro mensaje enseguida, se contesta una sola vez con todo junto.
  //    Cada mensaje espera desde que llegó; si llega otro, ese otro vuelve a esperar y es el que contesta.
  const waitS = Math.min(30, Math.max(3, Number((cfg as unknown as { burst_wait_seconds?: number }).burst_wait_seconds ?? DEFAULT_BURST_WAIT_S) || DEFAULT_BURST_WAIT_S));
  await sleep(waitS * 1000);
  const { data: latest } = await db.from("messages").select("id").eq("conversation_id", conv.id).eq("direction", "in").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (latest && latest.id !== item.messageId) return true;

  // 3) Límite de mensajes por persona.
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { data: recent } = await db.from("messages").select("created_at").eq("conversation_id", conv.id).eq("direction", "out").eq("author", "agent_ai").gte("created_at", since).limit(500);
  const stamps = (recent ?? []).map((r) => new Date(r.created_at as string).getTime());
  if (overRate(stamps, Date.now(), cfg.max_msgs_per_minute, cfg.max_msgs_per_day)) {
    await toHuman(db, conv.id, "Superó el límite de mensajes con el asistente");
    await notifyAdmins(db, "Asistente IA: conversación pausada por exceso de mensajes", `${item.name ?? "Contacto"} (${waIdToE164(item.waId)}) superó el límite. Revísala en la bandeja.`, "/whatsapp");
    await deps.sendText("Gracias por sus mensajes. Una persona del equipo de MAYA continuará la conversación en breve.", "bot");
    return true;
  }

  // 4) Contexto de confianza: historial de esta conversación, catálogos, contacto conocido.
  const phone = waIdToE164(item.waId);
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) return false;
  const [{ data: msgs }, { data: kb }, { data: cats }, { data: contacts }, { data: leads }] = await Promise.all([
    db.from("messages").select("direction, author, msg_type, body, created_at").eq("conversation_id", conv.id).order("created_at", { ascending: false }).limit(30),
    db.from("bot_knowledge").select("category, title, content, questions, keywords").eq("is_active", true).order("position"),
    db.from("bot_catalogs").select("id, title, description, file_name").eq("is_active", true).order("position"),
    db.from("contacts").select("first_name, owner_id, is_active").or(`whatsapp_e164.eq.${phone},phone_e164.eq.${phone}`).limit(5),
    db.from("leads").select("name, owner_id, created_at").eq("whatsapp_e164", phone).order("created_at", { ascending: false }).limit(5),
  ]);
  const ownerIds = [...new Set([...(contacts ?? []), ...(leads ?? [])].map((r) => r.owner_id as string | null).filter(Boolean))] as string[];
  const { data: owners } = ownerIds.length ? await db.from("profiles").select("id").in("id", ownerIds).eq("is_active", true) : { data: [] };
  const known = pickKnownContact((contacts ?? []) as never[], (leads ?? []) as never[], new Set((owners ?? []).map((o) => o.id as string)));
  const { options, idByCode } = catalogOptions((cats ?? []) as CatalogRow[]);
  const context = toAgentContext(cfg, options, known);

  const history: ChatTurn[] = historyFromMessages(((msgs ?? []) as MessageRow[]).reverse());
  if (item.raw.type === "image" && item.raw.image?.id) {
    const image = await downloadImage(item.raw.image.id, deps);
    const caption = (item.raw.image.caption ?? "").slice(0, 500);
    const last = history[history.length - 1];
    if (last?.role === "cliente") {
      last.text = caption || "(La persona envió una foto.)";
      if (image) last.image = image;
    } else history.push({ role: "cliente", text: caption || "(La persona envió una foto.)", ...(image ? { image } : {}) });
  }
  if (!history.length || history[history.length - 1].role !== "cliente") return true;

  // 5) Turno del asistente.
  const prev = (conv.ai_state && typeof conv.ai_state === "object" ? conv.ai_state : {}) as AgentState;
  const state: AgentState = { data: { ...(prev.data ?? {}) }, outcome: prev.outcome, summary: prev.summary, catalogs_sent: prev.catalogs_sent ?? [] };
  const started = Date.now();
  let result;
  try {
    result = await runAgent({ settings: cfg, knowledge: (kb ?? []) as KnowledgeItem[], history, state, call: claudeClient(apiKey, 25_000), context });
  } catch (e) {
    await logRun(db, { conversationId: conv.id, error: String(e instanceof Error ? e.message : e).slice(0, 300), latency: Date.now() - started });
    await notifyOnce(db, "Asistente IA: no respondió", `Claude no respondió (${String(e instanceof Error ? e.message : e).slice(0, 160)}). Mientras tanto contesta el menú.`, "/whatsapp/asistente", deps.timezone);
    return false;
  }

  // 6) Seguridad: strikes por manipulación o respuesta bloqueada.
  const strike = result.flags.includes("manipulacion") || result.blocked;
  const strikes = conv.ai_strikes + (strike ? 1 : 0);
  const blockNow = strike && strikes >= cfg.max_strikes;

  // Hasta dos mensajes, como escribe una persona: la IA separa las ideas con una línea en blanco (ADR-127).
  const parts = splitReply(result.reply);
  for (const [i, part] of parts.entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, 1200));
    await deps.sendText(part, "agent_ai");
  }
  for (const ev of result.events) if (ev.type === "catalogo") await sendCatalog(idByCode.get(ev.code), item, deps);

  // 7) Lo que decidió (solo efectos acotados y validados).
  await applyOutcome(item, conv, result.events, result.state, known?.ownerId ?? null, deps);

  const patch: Record<string, unknown> = { ai_state: result.state, ai_summary: result.state.summary ?? null, ai_strikes: strikes };
  if (blockNow) {
    Object.assign(patch, { ai_blocked: true, status: "human", needs_human: true, human_reason: "La IA se apagó en esta conversación por intentos de manipulación", bot_paused_until: null });
    await notifyAdmins(db, "Asistente IA: posible intento de manipulación", `${item.name ?? "Contacto"} (${phone}) intentó cambiar las reglas del asistente ${strikes} veces. La IA ya no contesta en esa conversación.`, "/whatsapp");
  }
  await db.from("conversations").update(patch).eq("id", conv.id);
  await logRun(db, {
    conversationId: conv.id,
    model: result.model,
    usage: result.usage,
    latency: Date.now() - started,
    tools: result.events.map((e) => e.type),
    flags: result.flags,
    blocked: !!result.blocked,
    outcome: result.state.outcome ?? null,
    cost: costUsd(result.usage.input, result.usage.output, Number(cfg.price_input_per_mtok), Number(cfg.price_output_per_mtok)),
  });
  return true;
}

async function applyOutcome(item: LiveItem, conv: LiveConversation, events: AgentEvent[], state: AgentState, ownerId: string | null, deps: LiveDeps) {
  const { db } = deps;
  const phone = waIdToE164(item.waId);
  const pause = new Date(Date.now() + deps.pauseDays * 86_400_000).toISOString();
  const details = { data: state.data, ...(conv.ad_referral ? { anuncio: conv.ad_referral } : {}) };

  for (const ev of events) {
    if (ev.type === "prospecto" || ev.type === "proveedor") {
      const supplier = ev.type === "proveedor";
      const hit = !supplier && state.data.ubicacion ? matchRegion(state.data.ubicacion, deps.aliases) : null;
      const contact = supplier ? await routingContact(db, { kind: "compras" }) : hit ? await routingContact(db, { kind: "region", region_id: hit.regionId }) : null;
      await upsertRequest(db, conv.id, {
        kind: supplier ? "area" : "prospecto",
        phone_e164: phone,
        display_name: supplier && state.data.empresa ? `${state.data.nombre || item.name || ""} · ${state.data.empresa}`.replace(/^ · /, "") : state.data.nombre || item.name,
        profile: supplier ? "Proveedor" : state.data.perfil ?? null,
        location_text: (supplier ? state.data.origen : state.data.ubicacion) ?? null,
        region_id: hit?.regionId ?? null,
        suggested_contact_id: contact,
        summary: ev.summary,
        details,
      });
      await db.from("conversations").update({ status: "routed", bot_step: "done", region_id: hit?.regionId ?? null, location_text: state.data.ubicacion ?? null, routing_contact_id: contact, bot_paused_until: pause }).eq("id", conv.id);
      await db.from("assignment_log").insert({ conversation_id: conv.id, routing_contact_id: contact, assigned_to: null, rule: supplier ? "ia_proveedor" : "ia_prospecto", reason: ev.summary.slice(0, 300), actor: "bot" });
    }
    if (ev.type === "asesor" && ownerId) {
      const { data: rc } = await db.from("routing_contacts").select("id").eq("profile_id", ownerId).eq("is_active", true).limit(1).maybeSingle();
      await upsertRequest(db, conv.id, { kind: "chat", phone_e164: phone, display_name: state.data.nombre || item.name, profile: "Cliente con asesor", location_text: state.data.ubicacion ?? null, region_id: null, suggested_contact_id: rc?.id ?? null, summary: ev.summary, details });
      await db.from("notifications").insert({ user_id: ownerId, kind: "solicitud_area", title: "Tu contacto escribió por WhatsApp", body: `${state.data.nombre || item.name || "Contacto"} (${phone}): ${ev.summary}`.slice(0, 500), link: null });
      await db.from("conversations").update({ status: "routed", bot_step: "done", routing_contact_id: rc?.id ?? null, bot_paused_until: pause }).eq("id", conv.id);
    }
    if (ev.type === "ayuda") {
      await upsertRequest(db, conv.id, { kind: "chat", phone_e164: phone, display_name: state.data.nombre || item.name, profile: state.data.perfil ?? null, location_text: state.data.ubicacion ?? null, region_id: null, suggested_contact_id: null, summary: [ev.reason, ev.summary].filter(Boolean).join(" · "), details });
      await toHuman(db, conv.id, ev.reason);
      await notifyAdmins(db, "El asistente necesita ayuda", `${state.data.nombre || item.name || "Contacto"} (${phone}): ${ev.reason}`.slice(0, 500), "/whatsapp");
      if (ev.question) await db.from("bot_gaps").insert({ conversation_id: conv.id, question: ev.question.slice(0, 300), reason: ev.reason.slice(0, 300) });
    }
  }
}

/** Una sola solicitud abierta por conversación: si ya hay una nueva, se actualiza. */
async function upsertRequest(db: SupabaseClient, conversationId: string, r: Record<string, unknown>) {
  const { data: open } = await db.from("whatsapp_requests").select("id").eq("conversation_id", conversationId).eq("status", "nuevo").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const row = { ...r, source: "ia" };
  if (open) await db.from("whatsapp_requests").update(row).eq("id", open.id);
  else await db.from("whatsapp_requests").insert({ ...row, conversation_id: conversationId });
}

async function routingContact(db: SupabaseClient, f: { kind: string; region_id?: string }): Promise<string | null> {
  let q = db.from("routing_contacts").select("id").eq("kind", f.kind).eq("is_active", true);
  if (f.region_id) q = q.eq("region_id", f.region_id);
  const { data } = await q.limit(1).maybeSingle();
  return (data?.id as string) ?? null;
}

async function toHuman(db: SupabaseClient, conversationId: string, reason: string) {
  await db.from("conversations").update({ status: "human", needs_human: true, human_reason: reason.slice(0, 300), bot_paused_until: null }).eq("id", conversationId);
}

async function adminIds(db: SupabaseClient): Promise<string[]> {
  const { data: perms } = await db.from("role_permissions").select("role_id").in("permission_code", ADMIN_PERMS);
  const roleIds = [...new Set((perms ?? []).map((r) => r.role_id))];
  if (!roleIds.length) return [];
  const { data: links } = await db.from("user_roles").select("user_id").in("role_id", roleIds);
  const candidates = [...new Set((links ?? []).map((u) => u.user_id as string))];
  if (!candidates.length) return [];
  const { data: active } = await db.from("profiles").select("id").in("id", candidates).eq("is_active", true);
  return (active ?? []).map((p) => p.id as string);
}

async function notifyAdmins(db: SupabaseClient, title: string, body: string, link: string) {
  const ids = await adminIds(db);
  if (ids.length) await db.from("notifications").insert(ids.map((user_id) => ({ user_id, kind: "sistema", title, body: body.slice(0, 500), link })));
}

/** Avisa una sola vez por día con el mismo título. */
async function notifyOnce(db: SupabaseClient, title: string, body: string, link: string, timezone: string) {
  const { data } = await db.from("notifications").select("id").eq("title", title).gte("created_at", startOfDayIso(timezone)).limit(1).maybeSingle();
  if (!data) await notifyAdmins(db, title, body, link);
}

/** Foto que mandó la persona (solo JPG, PNG o WebP de hasta 5 MB). */
async function downloadImage(mediaId: string, deps: LiveDeps): Promise<{ mediaType: string; base64: string } | null> {
  try {
    if (!/^\d{5,30}$/.test(mediaId)) return null;
    const meta = await fetch(`${deps.graph()}/${mediaId}`, { headers: { Authorization: `Bearer ${deps.token()}` }, signal: AbortSignal.timeout(10_000) });
    if (!meta.ok) return null;
    const info = (await meta.json()) as { url?: string; mime_type?: string; file_size?: number };
    if (!info.url || !IMAGE_TYPES.includes(info.mime_type ?? "") || (info.file_size ?? 0) > MAX_IMAGE_BYTES) return null;
    if (!/^https:\/\/[a-z0-9.-]+\.(fbsbx|facebook|whatsapp)\.(com|net)\//i.test(info.url)) return null;
    const file = await fetch(info.url, { headers: { Authorization: `Bearer ${deps.token()}` }, signal: AbortSignal.timeout(15_000) });
    if (!file.ok) return null;
    const buf = new Uint8Array(await file.arrayBuffer());
    if (buf.byteLength > MAX_IMAGE_BYTES) return null;
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { mediaType: info.mime_type!, base64: btoa(bin) };
  } catch {
    return null;
  }
}

/**
 * Envía un catálogo: el archivo sale del bucket privado y se sube a WhatsApp (sin ligas públicas).
 * El id de WhatsApp se guarda por número y se reutiliza 25 días.
 */
async function sendCatalog(catalogId: string | undefined, item: LiveItem, deps: LiveDeps) {
  if (!catalogId) return;
  const { db } = deps;
  const { data: cat } = await db.from("bot_catalogs").select("id, title, storage_path, file_name, is_active, wa_media_id, wa_media_at").eq("id", catalogId).maybeSingle();
  if (!cat || !cat.is_active) return;
  const prefix = `${item.phoneNumberId}:`;
  let mediaId: string | null = null;
  if (cat.wa_media_id?.startsWith(prefix) && cat.wa_media_at && Date.now() - new Date(cat.wa_media_at).getTime() < 25 * 86_400_000) mediaId = cat.wa_media_id.slice(prefix.length);
  if (!mediaId) {
    const { data: file, error } = await db.storage.from("bot-catalogos").download(cat.storage_path);
    if (error || !file) return void console.error("whatsapp-webhook: no se pudo leer el catálogo", cat.storage_path, error);
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", "application/pdf");
    form.append("file", new Blob([await file.arrayBuffer()], { type: "application/pdf" }), cat.file_name);
    const up = await fetch(`${deps.graph()}/${item.phoneNumberId}/media`, { method: "POST", headers: { Authorization: `Bearer ${deps.token()}` }, body: form, signal: AbortSignal.timeout(60_000) });
    const json = await up.json().catch(() => ({}));
    if (!up.ok || !json?.id) return void console.error("whatsapp-webhook: no se pudo subir el catálogo", JSON.stringify(json).slice(0, 300));
    mediaId = String(json.id);
    await db.from("bot_catalogs").update({ wa_media_id: prefix + mediaId, wa_media_at: new Date().toISOString() }).eq("id", cat.id);
  }
  const to = waIdToE164(item.waId).replace("+", "");
  const payload = { type: "document", document: { id: mediaId, filename: cat.file_name, caption: cat.title } };
  const res = await fetch(`${deps.graph()}/${item.phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${deps.token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, ...payload }),
    signal: AbortSignal.timeout(20_000),
  });
  const json = await res.json().catch(() => ({}));
  await db.from("messages").insert({
    conversation_id: item.conversationId,
    direction: "out",
    author: "agent_ai",
    msg_type: "document",
    body: `[Catálogo] ${cat.title}`,
    payload,
    external_id: json?.messages?.[0]?.id ?? null,
    status: res.ok ? "sent" : "failed",
    error: res.ok ? null : JSON.stringify(json?.error ?? json).slice(0, 500),
  });
}

async function logRun(db: SupabaseClient, r: { conversationId: string; model?: string; usage?: { input: number; output: number }; latency: number; tools?: string[]; flags?: string[]; blocked?: boolean; outcome?: string | null; cost?: number; error?: string }) {
  try {
    await db.from("bot_ai_runs").insert({
      conversation_id: r.conversationId,
      mode: "live",
      model: r.model ?? null,
      input_tokens: r.usage?.input ?? 0,
      output_tokens: r.usage?.output ?? 0,
      latency_ms: r.latency,
      tools: r.tools ?? [],
      flags: r.flags ?? [],
      blocked: r.blocked ?? false,
      outcome: r.outcome ?? null,
      cost_usd: r.cost ?? 0,
      error: r.error ?? null,
    });
  } catch {
    // El registro nunca debe tumbar la respuesta.
  }
}

