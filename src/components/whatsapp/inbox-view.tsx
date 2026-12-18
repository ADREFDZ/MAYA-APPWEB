"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { Avatar, Badge, Button, Drawer, EmptyState, SearchField, Select, cn, useToast } from "@/components/ui";
import { assignRequest, setRequestStatus } from "@/app/(workspace)/admin/whatsapp/actions";
import { useRealtime, realtimeClient } from "@/lib/realtime";
import { loadInbox, type InboxData } from "@/lib/whatsapp/data";
import {
  AUTHOR_LABEL,
  AUTHOR_LABEL_EN,
  MESSAGE_FIELDS,
  STATUS_LABEL,
  STATUS_LABEL_EN,
  checkFile,
  contactName,
  conversationState,
  formatBytes,
  formatPhone,
  isTeamChat,
  matchesFilter,
  matchesSearch,
  messageText,
  renderTemplate,
  safeFileName,
  shortTime,
  sortConversations,
  templateSlots,
  upsertMessage,
  windowInfo,
  windowShort,
  type ConvState,
  type InboxConversation,
  type InboxFilter,
  type InboxIdentity,
  type InboxMessage,
  type InboxQuickReply,
  type InboxRequest,
  type InboxTemplate,
} from "@/lib/whatsapp/inbox";
import { useLocale, useTr, useTrLoose } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";
import { Icon } from "@/components/layout/icons";

/**
 * WhatsApp → Bandeja (ADR-077 Parte 3, ADR-078).
 * Lista de chats, conversación y datos del cliente. Tiempo real fila por fila (canal privado whatsapp:inbox:all);
 * al reconectar se recarga una sola vez. Enviar, tomar y regresar al bot pasan por la Edge Function whatsapp-enviar.
 */

/** Ícono para un archivo por su tipo MIME. */
function kindIcon(mime: string): "image" | "audio" | "video" | "document" {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  return "document";
}

/** Filtros rápidos (ADR-123): primero lo que espera a una persona. */
const FILTERS: { key: InboxFilter; label: string }[] = [
  { key: "esperan", label: "Esperan a una persona" },
  { key: "sin_leer", label: "Sin leer" },
  { key: "ia", label: "Atiende la IA" },
  { key: "equipo", label: "Equipo" },
  { key: "todos", label: "Todos" },
];
/** Etiqueta de quién atiende: punto de color para IA/persona/espera; azul para el equipo (ADR-123). */
function StatePill({ st, className }: { st: ConvState; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs",
        st.tone === "info" ? "bg-(--maya-status-info)/10 text-(--maya-status-info)" : "bg-(--surface-subtle) text-ink",
        className,
      )}
    >
      {(st.tone === "ok" || st.tone === "warning") && (
        <span className={cn("size-1.5 rounded-full", st.tone === "ok" ? "bg-(--maya-status-ok)" : "bg-(--maya-status-warning)")} aria-hidden />
      )}
      {st.label}
    </span>
  );
}
const LABEL = "text-xs uppercase tracking-[0.1em] text-ink-muted";
const PAGE = 200;

type Me = { id: string; name: string };

async function callSend(body: Record<string, unknown>): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  const { data, error } = await realtimeClient().functions.invoke("whatsapp-enviar", { body });
  if (!error) return { ok: true, data: (data ?? {}) as Record<string, unknown> };
  let message = "No se pudo conectar con WhatsApp. Intenta de nuevo.";
  try {
    const ctx = (error as { context?: Response }).context;
    const j = ctx ? await ctx.json() : null;
    if (j?.error) message = j.error;
  } catch {
    // mensaje general
  }
  return { ok: false, error: message };
}

export function InboxView({ initial, me, openId = null }: { initial: InboxData; me: Me; openId?: string | null }) {
  const tr = useTr(WHATSAPP);
  const locale = useLocale();
  const tl = useTrLoose(WHATSAPP);
  const toast = useToast();
  const [data, setData] = useState<InboxData>(initial);
  const [filter, setFilter] = useState<InboxFilter>(() => (initial.conversations.some((c) => matchesFilter(c, "esperan", me.id)) ? "esperan" : "todos"));
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [mobileChat, setMobileChat] = useState(false);
  const selectedRef = useRef<string | null>(null);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  const names = useMemo(() => ({ ...data.names, [me.id]: me.name }), [data.names, me]);

  // ---------- datos ----------
  const resync = useCallback(async () => {
    const fresh = await loadInbox(realtimeClient());
    if (!fresh.error) setData(fresh);
    const id = selectedRef.current;
    if (id) void loadMessages(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadMessages = useCallback(async (convId: string) => {
    setLoadingMsgs(true);
    const { data: rows } = await realtimeClient()
      .from("messages")
      .select(MESSAGE_FIELDS)
      .eq("conversation_id", convId)
      .order("created_at", { ascending: false })
      .limit(PAGE);
    if (selectedRef.current === convId) {
      setMessages(((rows ?? []) as InboxMessage[]).reverse());
      setLoadingMsgs(false);
    }
  }, []);

  const markRead = useCallback(async (convId: string) => {
    setData((d) => ({ ...d, conversations: d.conversations.map((c) => (c.id === convId ? { ...c, unread_count: 0 } : c)) }));
    await realtimeClient().rpc("inbox_mark_read", { p_conversation_id: convId });
  }, []);

  const open = (id: string) => {
    selectedRef.current = id;
    setSelected(id);
    setMessages([]);
    setMobileChat(true);
    void loadMessages(id);
    void markRead(id);
  };

  // Enlace directo desde un aviso: abre la conversación una sola vez.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !openId || !initial.conversations.some((c) => c.id === openId)) return;
    opened.current = true;
    open(openId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  // Identidad de una conversación nueva que llegó por tiempo real.
  const ensureIdentity = useCallback(async (identityId: string) => {
    const { data: row } = await realtimeClient().from("channel_identities").select("id, display_name, address_book_name, external_id").eq("id", identityId).maybeSingle();
    if (row) setData((d) => ({ ...d, identities: { ...d.identities, [row.id]: row as InboxIdentity } }));
  }, []);

  // ---------- tiempo real ----------
  useRealtime<Record<string, unknown>>(
    ["whatsapp:inbox:all"],
    (c) => {
      if (c.table === "conversations") {
        const rec = c.record as unknown as InboxConversation | null;
        if (c.op === "DELETE") {
          const oldId = (c.old as { id?: string } | null)?.id;
          setData((d) => ({ ...d, conversations: d.conversations.filter((x) => x.id !== oldId) }));
          return;
        }
        if (!rec) return;
        setData((d) => {
          const exists = d.conversations.some((x) => x.id === rec.id);
          if (!exists && !d.identities[rec.identity_id]) void ensureIdentity(rec.identity_id);
          const merged = exists ? d.conversations.map((x) => (x.id === rec.id ? { ...x, ...rec } : x)) : [rec, ...d.conversations];
          return { ...d, conversations: merged };
        });
        // Si el chat está abierto y visible, lo que llega ya está leído.
        if (rec.id === selectedRef.current && rec.unread_count > 0 && !document.hidden) void markRead(rec.id);
        return;
      }
      if (c.table === "messages") {
        const m = c.record as unknown as InboxMessage | null;
        if (!m || m.conversation_id !== selectedRef.current) return;
        setMessages((list) => upsertMessage(list, m));
      }
    },
    { onResync: resync },
  );

  // ---------- lista ----------
  const counts = useMemo(() => {
    const out: Record<InboxFilter, number> = { esperan: 0, sin_leer: 0, ia: 0, equipo: 0, mios: 0, todos: 0 };
    for (const c of data.conversations) for (const f of FILTERS) if (matchesFilter(c, f.key, me.id)) out[f.key]++;
    return out;
  }, [data.conversations, me.id]);

  const visible = useMemo(
    () => sortConversations(data.conversations).filter((c) => matchesFilter(c, filter, me.id) && matchesSearch(c, data.identities[c.identity_id], q)),
    [data.conversations, data.identities, filter, q, me.id],
  );

  const current = data.conversations.find((c) => c.id === selected) ?? null;
  const patchRequest = useCallback(
    (r: InboxRequest) => setData((d) => ({ ...d, requests: { ...d.requests, [r.conversation_id]: r } })),
    [],
  );

  return (
    // En escritorio la Bandeja ocupa toda la tarjeta blanca de la página, sin marco propio (como la maqueta, ADR-123).
    <div className="grid h-[calc(100dvh-8.5rem)] min-h-[520px] overflow-hidden rounded-(--radius-card) border border-(--border-card) bg-white md:-mx-8 md:-mt-6 md:-mb-10 md:h-[calc(100dvh-5.25rem)] md:rounded-[20px] md:border-0 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_300px]">
      {/* Lista de chats */}
      <section className={cn("flex min-h-0 flex-col overflow-hidden border-(--border-card) lg:border-r", mobileChat && "hidden lg:flex")} aria-label={tr("Conversaciones")}>
        <div className="space-y-3 px-4 pt-4 pb-3">
          <div className="flex items-baseline justify-between gap-2">
            <h1 className="text-lg font-normal text-ink">{tr("Bandeja")}</h1>
            <p className="text-xs text-ink-muted tabular-nums">
              {counts.esperan > 0 ? <span className="text-(--maya-status-warning)">{tr("{n} esperan", { n: counts.esperan })}</span> : tr("Nadie espera")}
              {counts.sin_leer > 0 ? tr(" · {sin_leer} sin leer", { sin_leer: counts.sin_leer }) : ""}
            </p>
          </div>
          <SearchField value={q} onChange={setQ} label={tr("Buscar conversaciones")} placeholder={tr("Buscar por nombre, teléfono o mensaje")} />
        </div>
        <div className="flex flex-wrap gap-1.5 border-b border-(--border-card) px-4 pb-3" role="group" aria-label={tr("Filtros")}>
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs transition-colors",
                filter === f.key ? "border-(--maya-neutral-black) bg-(--maya-neutral-black) !text-white" : "border-(--border-card) bg-white text-ink hover:bg-(--surface-subtle)",
              )}
            >
              {tl(f.label)}
              {f.key !== "todos" && counts[f.key] > 0 && <span className="ml-1 tabular-nums opacity-60">{counts[f.key]}</span>}
            </button>
          ))}
        </div>
        {data.error && <p className="p-4 text-sm text-(--maya-status-danger)">{data.error}</p>}
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {visible.length === 0 && (
            <li className="p-6">
              <EmptyState compact title={data.conversations.length ? tr("Nada con estos filtros") : tr("Todavía no hay conversaciones")} description={data.conversations.length ? tr("Prueba con otro filtro o búsqueda.") : tr("Cuando alguien escriba al WhatsApp de MAYA aparecerá aquí.")} />
            </li>
          )}
          {visible.map((c) => {
            const who = data.identities[c.identity_id];
            const st = conversationState(c, me.id, names, locale);
            const active = c.id === selected;
            const waiting = !!c.needs_human && !c.taken_by;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => open(c.id)}
                  className={cn(
                    "flex w-full gap-3 border-b border-(--border-card) px-4 py-3 text-left transition-colors hover:bg-(--surface-canvas)",
                    active && "bg-(--surface-canvas)",
                    waiting && "shadow-[inset_3px_0_0_var(--maya-status-warning)]",
                  )}
                >
                  <Avatar name={contactName(who, locale)} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className={cn("truncate text-sm text-ink", c.unread_count > 0 ? "font-semibold" : "font-medium")}>{contactName(who, locale)}</span>
                        {c.unread_count > 0 && (
                          <span className="shrink-0 rounded-full bg-(--maya-status-ok) px-1.5 text-[11px] leading-4 !text-white tabular-nums" aria-label={tr("{unread_count} sin leer", { unread_count: c.unread_count })}>
                            {c.unread_count}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-xs text-ink-muted tabular-nums">{shortTime(c.last_message_at, undefined, locale)}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-ink-muted">
                      {c.last_message_direction === "out" ? `${c.last_message_author === "user" ? tr("Tú") : c.last_message_author === "agent_ai" ? "IA" : "Bot"}: ` : ""}
                      {c.last_message_preview ?? "—"}
                    </span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <StatePill st={st} />
                      {data.channels[c.channel_id]?.is_test && <span className="rounded-full border border-(--border-card) px-2 py-0.5 text-xs text-ink-muted">{tr("Prueba")}</span>}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Conversación */}
      <section className={cn("min-h-0 flex-col overflow-hidden bg-(--surface-canvas)", mobileChat ? "flex" : "hidden lg:flex")} aria-label={tr("Conversación")}>
        {current ? (
          <Chat
            key={current.id}
            conv={current}
            identity={data.identities[current.identity_id]}
            me={me}
            names={names}
            messages={messages}
            loading={loadingMsgs}
            onBack={() => setMobileChat(false)}
            onOptimistic={(m) => setMessages((list) => upsertMessage(list, m))}
            onFailed={(ref, error) => setMessages((list) => list.map((x) => (x.client_ref === ref && x.id.startsWith("tmp-") ? { ...x, status: "failed", error } : x)))}
            onConv={(patch) => setData((d) => ({ ...d, conversations: d.conversations.map((x) => (x.id === current.id ? { ...x, ...patch } : x)) }))}
            toast={toast}
            quickReplies={data.quickReplies}
            templates={data.templates.filter((t) => t.waba_id === data.channels[current.channel_id]?.waba_id)}
            details={<Details conv={current} identity={data.identities[current.identity_id]} request={data.requests[current.id]} contacts={data.contacts} options={data.contactOptions} onRequest={patchRequest} messages={messages} />}
          />
        ) : (
          <div className="grid flex-1 place-items-center p-6">
            <EmptyState title={tr("Elige una conversación")} description={tr("Aquí verás los mensajes del cliente, del asistente y los tuyos.")} />
          </div>
        )}
      </section>

      {/* Datos del cliente */}
      <aside className="hidden min-h-0 flex-col overflow-y-auto border-l border-(--border-card) bg-white xl:flex" aria-label={tr("Datos del cliente")}>
        {current ? (
          <Details conv={current} identity={data.identities[current.identity_id]} request={data.requests[current.id]} contacts={data.contacts} options={data.contactOptions} onRequest={patchRequest} messages={messages} />
        ) : (
          <p className="p-5 text-sm text-ink-muted">{tr("Los datos del cliente aparecen al abrir una conversación.")}</p>
        )}
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Conversación
// ---------------------------------------------------------------------------
function Chat({
  conv, identity, me, names, messages, loading, onBack, onOptimistic, onFailed, onConv, toast, quickReplies, templates, details,
}: {
  conv: InboxConversation;
  identity: InboxIdentity | undefined;
  me: Me;
  names: Record<string, string>;
  messages: InboxMessage[];
  loading: boolean;
  onBack: () => void;
  onOptimistic: (m: InboxMessage) => void;
  onFailed: (ref: string, error: string) => void;
  onConv: (patch: Partial<InboxConversation>) => void;
  toast: ReturnType<typeof useToast>;
  quickReplies: InboxQuickReply[];
  templates: InboxTemplate[];
  details: ReactNode;
}) {
  const tr = useTr(WHATSAPP);
  const locale = useLocale();
  const [text, setText] = useState("");
  const [showDetails, setShowDetails] = useState(false);
  const [showQuick, setShowQuick] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [preview, setPreview] = useState<string | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<null | "send" | "take" | "release">(null);
  const [now, setNow] = useState(() => new Date());
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const draftKey = `maya-inbox-draft-${conv.id}`;

  useEffect(() => {
    try { setText(sessionStorage.getItem(draftKey) ?? ""); } catch { /* sin almacenamiento */ }
  }, [draftKey]);
  useEffect(() => {
    try { if (text) sessionStorage.setItem(draftKey, text); else sessionStorage.removeItem(draftKey); } catch { /* sin almacenamiento */ }
  }, [text, draftKey]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  // Baja sola al último mensaje solo si ya estabas abajo (o si el mensaje es tuyo).
  const last = messages[messages.length - 1];
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (atBottom || last?.author === "user") el.scrollTo({ top: el.scrollHeight });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, conv.id]);
  const onScroll = () => {
    const el = scroller.current;
    if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };
  const toBottom = () => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });

  // La caja de texto crece con el mensaje (hasta 6 renglones).
  useEffect(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = "auto";
    // + 2 px del borde (border-box); la barra de desplazamiento solo aparece al pasar de 160 px.
    const full = el.scrollHeight + 2;
    el.style.height = `${Math.min(full, 160)}px`;
    el.style.overflowY = full > 160 ? "auto" : "hidden";
  }, [text]);

  // Vista previa de la foto antes de enviarla.
  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const win = windowInfo(conv.window_expires_at, now, locale);
  const winShort = windowShort(conv.window_expires_at, now, locale);
  const taken = !!conv.taken_by;

  const pickFile = (f: File | null) => {
    if (!f) return;
    const problem = checkFile(f.type, f.size, locale);
    if (problem) {
      toast.error(problem);
      return;
    }
    setFile(f);
  };

  const send = async () => {
    const body = text.trim();
    if ((!body && !file) || busy) return;
    const ref = crypto.randomUUID();
    setBusy("send");
    const base: InboxMessage = {
      id: `tmp-${ref}`, conversation_id: conv.id, direction: "out", author: "user", msg_type: file ? "document" : "text",
      body: body || (file ? file.name : ""), status: "sending", error: null, sent_by: me.id, client_ref: ref,
      media_path: null, media_mime: file?.type ?? null, media_filename: file?.name ?? null, media_size: file?.size ?? null, media_status: file ? "uploading" : null,
      created_at: new Date().toISOString(),
    };
    onOptimistic(base);
    setText("");
    const sending = file;
    setFile(null);
    try {
      let res;
      if (sending) {
        const path = `outbound/${conv.id}/${ref}-${safeFileName(sending.name)}`;
        const up = await realtimeClient().storage.from("whatsapp-media").upload(path, sending, { contentType: sending.type || "application/octet-stream", upsert: false });
        if (up.error) throw new Error(tr("No se pudo subir el archivo. Revisa tu conexión e intenta de nuevo."));
        res = await callSend({ action: "send_media", conversation_id: conv.id, storage_path: path, caption: body, client_ref: ref });
      } else {
        res = await callSend({ action: "send_text", conversation_id: conv.id, text: body, client_ref: ref });
      }
      if (!res.ok) throw new Error(res.error);
      onConv({ taken_by: me.id, status: "human", needs_human: false });
    } catch (e) {
      const msg = e instanceof Error ? e.message : tr("No se envió el mensaje.");
      onFailed(ref, msg);
      toast.error(msg);
      if (body) setText(body);
    } finally {
      setBusy(null);
    }
  };

  const take = async () => {
    setBusy("take");
    const prev = { taken_by: conv.taken_by, status: conv.status };
    onConv({ taken_by: me.id, status: "human", needs_human: false });
    const res = await callSend({ action: "take", conversation_id: conv.id });
    setBusy(null);
    if (!res.ok) { onConv(prev); toast.error(res.error); } else toast.ok(tr("Tomaste la conversación. El bot ya no contesta aquí."));
  };
  const release = async () => {
    setBusy("release");
    const prev = { taken_by: conv.taken_by, status: conv.status };
    onConv({ taken_by: null, status: "bot" });
    const res = await callSend({ action: "release", conversation_id: conv.id });
    setBusy(null);
    if (!res.ok) { onConv(prev); toast.error(res.error); } else toast.ok(tr("La conversación regresó al bot."));
  };

  const insertQuick = (q: InboxQuickReply) => {
    setText((t) => (t.trim() ? `${t.replace(/\s+$/, "")}\n${q.body}` : q.body));
    setShowQuick(false);
    requestAnimationFrame(() => textarea.current?.focus());
  };

  // Plantilla aprobada por Meta (ADR-125): es lo único que se puede mandar pasadas 24 h.
  const sendTemplate = async (t: InboxTemplate, params: string[]): Promise<boolean> => {
    const ref = crypto.randomUUID();
    onOptimistic({
      id: `tmp-${ref}`, conversation_id: conv.id, direction: "out", author: "user", msg_type: "template",
      body: renderTemplate(t.body, params), status: "sending", error: null, sent_by: me.id, client_ref: ref,
      media_path: null, media_mime: null, media_filename: null, media_size: null, media_status: null, created_at: new Date().toISOString(),
    });
    const res = await callSend({ action: "send_template", conversation_id: conv.id, template_id: t.id, params, client_ref: ref });
    if (!res.ok) {
      onFailed(ref, res.error);
      toast.error(res.error);
      return false;
    }
    onConv({ taken_by: me.id, status: "human", needs_human: false });
    toast.ok(tr("Plantilla enviada."));
    return true;
  };

  return (
    <>
      <header className="flex items-center gap-3 border-b border-(--border-card) bg-white px-4 py-3 sm:px-5">
        <button type="button" onClick={onBack} className="rounded-full px-2 py-1 text-sm text-ink-muted hover:text-ink lg:hidden" aria-label={tr("Volver a la lista")}>←</button>
        <Avatar name={contactName(identity, locale)} size={38} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-ink">{contactName(identity, locale)}</p>
          <p className="flex min-w-0 items-center gap-1.5 truncate text-xs text-ink-muted" title={win.label}>
            <span className="shrink-0 whitespace-nowrap">{identity ? formatPhone(identity.external_id) : ""}</span>
            <span aria-hidden>·</span>
            <span className={cn("size-1.5 shrink-0 rounded-full", winShort.open ? "bg-(--maya-status-ok)" : "bg-(--maya-status-warning)")} aria-hidden />
            <span className="truncate">{winShort.label}</span>
          </p>
        </div>
        <Button variant="secondary" size="sm" className="shrink-0 xl:hidden" onClick={() => setShowDetails(true)}>{tr("Datos")}</Button>
        {taken ? (
          <Button variant="secondary" size="sm" className="shrink-0 whitespace-nowrap" onClick={release} disabled={!!busy}>{busy === "release" ? "Regresando…" : tr("Regresar al bot")}</Button>
        ) : (
          <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={take} disabled={!!busy}>{busy === "take" ? "Tomando…" : tr("Tomar conversación")}</Button>
        )}
      </header>

      <div
        ref={scroller}
        onScroll={onScroll}
        onDragOver={(e) => { if (win.open && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); if (win.open) pickFile(e.dataTransfer.files?.[0] ?? null); }}
        className={cn("relative min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 py-5 sm:px-8", dragging && "outline-2 -outline-offset-8 outline-dashed outline-(--maya-neutral-black)/40")}
      >
        {dragging && <p className="pointer-events-none sticky top-2 z-10 mx-auto w-fit rounded-full bg-(--maya-neutral-black) px-4 py-1.5 text-xs font-medium !text-white">{tr("Suelta el archivo para adjuntarlo")}</p>}
        {loading && messages.length === 0 && <p className="text-center text-sm text-ink-muted">{tr("Cargando mensajes…")}</p>}
        {messages.map((m, i) => {
          const day = new Date(m.created_at).toDateString();
          const prevDay = i > 0 ? new Date(messages[i - 1].created_at).toDateString() : null;
          return (
            <div key={m.id}>
              {day !== prevDay && (
                <p className="my-2 text-center">
                  <span className="rounded-full bg-(--surface-subtle) px-3 py-0.5 text-xs text-ink-muted first-letter:uppercase">
                    {new Date(m.created_at).toLocaleDateString(locale === "en" ? "en-US" : "es-MX", { weekday: "long", day: "numeric", month: "long" })}
                  </span>
                </p>
              )}
              <Bubble m={m} me={me} names={names} grouped={i > 0 && day === prevDay && messages[i - 1].author === m.author && messages[i - 1].sent_by === m.sent_by && new Date(m.created_at).getTime() - new Date(messages[i - 1].created_at).getTime() < 5 * 60_000} />
            </div>
          );
        })}
        {conv.needs_human && !taken && (
          <p className="pt-2 text-center" role="status">
            <span
              className={cn(
                "inline-block max-w-[85%] rounded-lg border px-3 py-1.5 text-xs",
                isTeamChat(conv)
                  ? "border-(--maya-status-info)/25 bg-(--maya-status-info)/8 text-(--maya-status-info)"
                  : "border-(--maya-status-warning)/30 bg-(--maya-status-warning)/10 text-ink",
              )}
            >
              {isTeamChat(conv)
                ? tr("Te escribió alguien del equipo de MAYA: el bot no contesta. Responde tú desde aquí.")
                : conv.human_reason
                  ? tr("La IA te pasó la conversación: {reason}", { reason: conv.human_reason })
                  : tr("La IA te pasó la conversación.")}
            </span>
          </p>
        )}
      </div>

      {!atBottom && (
        <div className="relative">
          <button type="button" onClick={toBottom} className="absolute -top-12 right-5 rounded-full border border-(--border-card) bg-white px-3 py-1.5 text-xs font-medium text-ink shadow-sm hover:bg-(--surface-subtle)">
            ↓ Ir al último mensaje
          </button>
        </div>
      )}

      <footer className="border-t border-(--border-card) bg-white px-4 py-3 sm:px-5">
        {!win.open && (
          <div className="mb-2 flex flex-wrap items-center gap-3 rounded-xl border border-(--maya-status-warning)/30 bg-(--maya-status-warning)/10 px-3 py-2 text-xs text-ink">
            <span className="min-w-0 flex-1">{win.label}</span>
            <Button size="sm" onClick={() => setShowTemplates(true)}>{tr("Enviar plantilla")}</Button>
          </div>
        )}
        {file && (
          <div className="mb-2 flex items-center gap-3 rounded-xl bg-(--surface-subtle) px-3 py-2 text-xs">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {preview ? <img src={preview} alt="" className="size-12 rounded-lg object-cover" /> : <span className="grid size-12 place-items-center rounded-lg bg-white text-ink-muted"><Icon name={kindIcon(file?.type ?? "")} className="size-5" /></span>}
            <span className="min-w-0 truncate">{file.name} · {formatBytes(file.size)}</span>
            <button type="button" className="ml-auto text-ink-muted hover:text-ink" onClick={() => setFile(null)} aria-label={tr("Quitar archivo")}>{tr("Quitar")}</button>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input ref={fileInput} id={`file-${conv.id}`} type="file" className="hidden" onChange={(e) => { pickFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
          <input ref={photoInput} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => { pickFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
          <label htmlFor={`msg-${conv.id}`} className="sr-only">{tr("Mensaje")}</label>
          <textarea
            ref={textarea}
            onPaste={(e) => {
              const f = Array.from(e.clipboardData.files ?? [])[0];
              if (f && win.open) { e.preventDefault(); pickFile(f); }
            }}
            id={`msg-${conv.id}`}
            rows={1}
            value={text}
            disabled={!win.open}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            title={tr("Enter envía · Shift + Enter hace salto de línea · Arrastra o pega fotos y PDF")}
            placeholder={win.open ? (file ? tr("Agrega un comentario (opcional)…") : tr("Escribe un mensaje… (arrastra o pega archivos)")) : tr("Ventana cerrada: se necesita una plantilla (próximamente)")}
            className="max-h-40 min-h-11 w-full resize-none rounded-xl border border-(--border-card) bg-white px-3.5 py-2.5 text-sm text-ink outline-none focus:border-(--maya-neutral-black) disabled:opacity-60"
          />
          <div className="mt-2 flex items-center gap-1">
            <button type="button" disabled={!win.open} onClick={() => fileInput.current?.click()} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-ink-muted hover:bg-(--surface-subtle) hover:text-ink disabled:opacity-40">
              <Icon name="attach" className="size-4" /> {tr("Archivo")}
            </button>
            <button type="button" disabled={!win.open} onClick={() => photoInput.current?.click()} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-ink-muted hover:bg-(--surface-subtle) hover:text-ink disabled:opacity-40">
              <Icon name="image" className="size-4" /> {tr("Foto")}
            </button>
            <div className="relative">
              <button type="button" disabled={!win.open} aria-expanded={showQuick} onClick={() => setShowQuick((v) => !v)} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-ink-muted hover:bg-(--surface-subtle) hover:text-ink disabled:opacity-40">
                <Icon name="bolt" className="size-4" /> {tr("Rápidas")}
              </button>
              {showQuick && (
                <div className="absolute bottom-full left-0 z-20 mb-2 w-80 overflow-hidden rounded-xl border border-(--border-card) bg-white shadow-lg" role="menu">
                  <p className="border-b border-(--border-card) px-3 py-2 text-xs uppercase tracking-[0.1em] text-ink-muted">{tr("Respuestas rápidas")}</p>
                  <ul className="max-h-72 overflow-y-auto">
                    {quickReplies.length === 0 && (
                      <li className="px-3 py-3 text-xs text-ink-muted">
                        {tr("Aún no hay respuestas rápidas.")}{" "}
                        <Link href="/whatsapp/configuracion?tab=rapidas" className="underline">{tr("Crear una")}</Link>
                      </li>
                    )}
                    {quickReplies.map((q) => (
                      <li key={q.id}>
                        <button type="button" role="menuitem" onClick={() => insertQuick(q)} className="block w-full px-3 py-2 text-left hover:bg-(--surface-canvas)">
                          <span className="block text-sm text-ink">{q.title}</span>
                          <span className="line-clamp-2 text-xs text-ink-muted">{q.body}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <button type="button" onClick={() => setShowTemplates(true)} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-ink-muted hover:bg-(--surface-subtle) hover:text-ink">
              <Icon name="document" className="size-4" /> {tr("Plantilla")}
            </button>
            <Button type="submit" size="sm" className="ml-auto" disabled={!win.open || (!text.trim() && !file) || busy === "send"}>{busy === "send" ? tr("Enviando…") : tr("Enviar")}</Button>
          </div>
        </form>
      </footer>

      <Drawer flush open={showDetails} onClose={() => setShowDetails(false)} title={tr("Datos del cliente")} width="max-w-sm">
        {details}
      </Drawer>
      <Drawer open={showTemplates} onClose={() => setShowTemplates(false)} title={tr("Enviar plantilla")} width="max-w-md">
        <TemplatePicker templates={templates} onSend={async (t, p) => { if (await sendTemplate(t, p)) setShowTemplates(false); }} />
      </Drawer>
    </>
  );
}

// ---------------------------------------------------------------------------
// Burbuja de mensaje
// ---------------------------------------------------------------------------
const urlCache = new Map<string, string>();

function useSignedUrl(path: string | null) {
  const [url, setUrl] = useState<string | null>(path ? urlCache.get(path) ?? null : null);
  useEffect(() => {
    if (!path || urlCache.has(path)) return;
    let alive = true;
    void realtimeClient().storage.from("whatsapp-media").createSignedUrl(path, 3600).then(({ data }) => {
      if (data?.signedUrl && alive) {
        urlCache.set(path, data.signedUrl);
        setUrl(data.signedUrl);
      }
    });
    return () => { alive = false; };
  }, [path]);
  return url;
}

function Bubble({ m, me, names, grouped }: { m: InboxMessage; me: Me; names: Record<string, string>; grouped?: boolean }) {
  const tr = useTr(WHATSAPP);
  const locale = useLocale();
  const out = m.direction === "out";
  const who = m.author === "user" ? (m.sent_by && m.sent_by !== me.id ? names[m.sent_by] || tr("Equipo") : tr("Tú")) : (locale === "en" ? AUTHOR_LABEL_EN : AUTHOR_LABEL)[m.author] ?? m.author;
  const text = messageText(m);
  return (
    <div className={cn("flex flex-col", out ? "items-end" : "items-start", !grouped && "pt-2")}>
      {!grouped && <p className="mb-1 px-1 text-[11px] text-ink-muted">{who}</p>}
      <div
        className={cn(
          "max-w-[78%] rounded-2xl px-3 py-2 text-sm",
          !out && "rounded-tl-md border border-(--border-card) bg-white",
          out && "rounded-tr-md",
          out && m.author === "user" && "bg-(--maya-warm-gray-1)/55",
          out && (m.author === "agent_ai" || m.author === "bot") && "bg-(--maya-status-ok)/12",
          out && m.author === "business_app" && "bg-(--maya-status-info)/10",
        )}
      >
        <Media m={m} />
        {text && <p className="whitespace-pre-wrap break-words text-ink">{text}</p>}
        <p className="mt-1 flex justify-end gap-1 text-[11px] text-ink-muted tabular-nums">
          {new Date(m.created_at).toLocaleTimeString(locale === "en" ? "en-US" : "es-MX", { hour: "2-digit", minute: "2-digit" })}
          {out && m.status && <span className={cn(m.status === "failed" && "text-(--maya-status-danger)")}>· {(locale === "en" ? STATUS_LABEL_EN : STATUS_LABEL)[m.status] ?? m.status}</span>}
        </p>
        {m.status === "failed" && m.error && <p className="mt-1 text-xs text-(--maya-status-danger)">{m.error}</p>}
      </div>
    </div>
  );
}

function Media({ m }: { m: InboxMessage }) {
  const tr = useTr(WHATSAPP);
  const url = useSignedUrl(m.media_status === "stored" || m.media_status === "uploading" ? m.media_path : null);
  const kind = m.msg_type;
  if (!["image", "video", "audio", "document", "sticker"].includes(kind)) return null;
  if (m.media_status === "pending") return <p className="mb-1 text-xs text-ink-muted">{tr("Guardando archivo…")}</p>;
  if (m.media_status === "failed" && m.direction === "in") return <p className="mb-1 text-xs text-(--maya-status-danger)">{tr("No se pudo descargar el archivo de WhatsApp.")}</p>;
  if (!url) return m.media_path ? <p className="mb-1 text-xs text-ink-muted">{tr("Cargando archivo…")}</p> : null;
  if (kind === "image" || kind === "sticker") {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="mb-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={m.media_filename ?? tr("Imagen del chat")} className={cn("rounded-xl object-cover", kind === "sticker" ? "size-28" : "max-h-72 w-full max-w-xs")} />
      </a>
    );
  }
  if (kind === "video") return <video src={url} controls className="mb-1 max-h-72 w-full max-w-xs rounded-xl" />;
  if (kind === "audio") return <audio src={url} controls className="mb-1 w-64 max-w-full" />;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="mb-1 flex items-center gap-3 rounded-xl bg-(--surface-subtle) p-2 hover:bg-(--surface-subtle)/70">
      <span className="grid h-10 w-8 place-items-center rounded-md bg-(--maya-status-danger) text-xs font-semibold !text-white">
        {(m.media_filename?.split(".").pop() ?? "DOC").slice(0, 4).toUpperCase()}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-ink">{m.media_filename ?? "Documento"}</span>
        <span className="text-xs text-ink-muted">{formatBytes(m.media_size)} · Abrir</span>
      </span>
    </a>
  );
}

// ---------------------------------------------------------------------------
// Datos del cliente
// ---------------------------------------------------------------------------
function Details({
  conv, identity, request, contacts, options, onRequest, messages,
}: {
  conv: InboxConversation;
  identity: InboxIdentity | undefined;
  request: InboxData["requests"][string] | undefined;
  contacts: Record<string, string>;
  options: { id: string; label: string }[];
  onRequest: (r: InboxRequest) => void;
  messages: InboxMessage[];
}) {
  const tr = useTr(WHATSAPP);
  const locale = useLocale();
  const ai = (conv.ai_state && typeof conv.ai_state === "object" ? (conv.ai_state as { data?: Record<string, unknown> }).data : null) ?? null;
  const ad = conv.ad_referral && typeof conv.ad_referral === "object" ? (conv.ad_referral as Record<string, unknown>) : null;
  const files = messages.filter((m) => m.media_path && m.media_status === "stored");
  const LABELS: Record<string, string> = { nombre: tr("Nombre"), perfil: tr("Perfil"), ubicacion: tr("Ubicación"), necesidad: tr("Necesita"), proyecto: tr("Proyecto"), empresa: tr("Empresa") };
  return (
    <div className="divide-y divide-(--border-card) text-sm">
      <section className="p-5">
        <p className={LABEL}>{tr("Datos del chat")}</p>
        <p className="mt-3 text-base text-ink">{contactName(identity, locale)}</p>
        <p className="text-xs text-ink-muted">{[identity ? formatPhone(identity.external_id) : null, conv.location_text].filter(Boolean).join(" · ") || "—"}</p>
        {identity?.display_name && identity.address_book_name && <p className="text-xs text-ink-muted">{tr("En WhatsApp")}: {identity.display_name}</p>}
        {(ad || isTeamChat(conv)) && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {isTeamChat(conv) && <span className="rounded-full bg-(--maya-status-info)/10 px-2.5 py-0.5 text-xs text-(--maya-status-info)">{tr("Equipo MAYA")}</span>}
            {ad && <span className="rounded-full bg-(--surface-subtle) px-2.5 py-0.5 text-xs text-ink">{tr("Llegó por un anuncio")}</span>}
          </div>
        )}
      </section>

      <section className="p-5">
        <p className={cn(LABEL, "mb-2.5")}>{tr("Solicitud del bot")}</p>
        {request ? (
          <div className="space-y-1">
            <div className="flex justify-between gap-3">
              <span className="text-ink-muted">{tr("Estado")}</span>
              <Badge tone={request.status === "descartado" ? "neutral" : request.assigned_contact_id ? "ok" : "warning"}>
                {request.status === "descartado" ? tr("Descartada") : request.assigned_contact_id ? tr("Asignada") : tr("Por asignar")}
              </Badge>
            </div>
            {request.profile && <div className="flex justify-between gap-3"><span className="text-ink-muted">{tr("Perfil")}</span><span className="text-right">{request.profile}</span></div>}
            {request.location_text && <div className="flex justify-between gap-3"><span className="text-ink-muted">{tr("Ubicación")}</span><span className="text-right">{request.location_text}</span></div>}
            {request.assigned_contact_id && (
              <div className="flex justify-between gap-3"><span className="text-ink-muted">{tr("Asignada a")}</span><span className="text-right">{contacts[request.assigned_contact_id] ?? "—"}</span></div>
            )}
            {request.summary && <p className="pt-1 text-xs text-ink-muted">{request.summary}</p>}
            {!request.assigned_contact_id && request.status !== "descartado" && <AssignInline request={request} options={options} onDone={onRequest} />}
            <Link href={`/whatsapp/solicitudes?estado=todas`} className="inline-flex pt-1 text-xs text-ink-muted underline-offset-2 hover:text-ink hover:underline">
              {tr("Ver en Solicitudes")}
            </Link>
          </div>
        ) : (
          <p className="text-ink-muted">{tr("Todavía no hay solicitud registrada.")}</p>
        )}
      </section>

      <section className="p-5">
        <p className={cn(LABEL, "mb-2.5")}>{tr("Resumen de la IA")}</p>
        {ai && Object.keys(ai).length > 0 ? (
          <dl className="space-y-1">
            {Object.entries(ai).filter(([, v]) => v !== null && v !== "" && typeof v !== "object").map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-ink-muted">{LABELS[k] ?? k.replace(/_/g, " ")}</dt>
                <dd className="text-right text-ink">{String(v)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          !conv.ai_summary && <p className="text-ink-muted">—</p>
        )}
        {conv.ai_summary && <p className="mt-2 leading-relaxed text-ink">{conv.ai_summary}</p>}
      </section>

      <section className="p-5">
        <p className={cn(LABEL, "mb-2.5")}>{tr("Archivos")} · {files.length}</p>
        {files.length ? (
          <ul className="space-y-1">
            {files.map((f) => (
              <li key={f.id} className="flex min-w-0 items-center gap-2 text-ink">
                <Icon name={f.msg_type === "image" || f.msg_type === "sticker" ? "image" : f.msg_type === "audio" ? "audio" : f.msg_type === "video" ? "video" : "document"} className="size-4 shrink-0 text-ink-muted" /> <span className="truncate">{f.media_filename ?? shortTime(f.created_at, undefined, locale)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted">—</p>
        )}
      </section>
    </div>
  );
}

/** Asignar o descartar la solicitud sin salir de la Bandeja (ADR-123). */
function AssignInline({ request, options, onDone }: { request: InboxRequest; options: { id: string; label: string }[]; onDone: (r: InboxRequest) => void }) {
  const tr = useTr(WHATSAPP);
  const toast = useToast();
  const [value, setValue] = useState(request.suggested_contact_id ?? "");
  const [pending, start] = useTransition();
  const assign = () =>
    start(async () => {
      const fd = new FormData();
      fd.set("id", request.id);
      fd.set("assigned_contact_id", value);
      const res = await assignRequest({}, fd);
      if (res.error) toast.error(res.error);
      else {
        onDone({ ...request, assigned_contact_id: value, status: "asignado" });
        toast.ok(tr("Solicitud asignada. Se le avisó al responsable."));
        if (res.warning) toast.error(res.warning);
      }
    });
  const discard = () =>
    start(async () => {
      await setRequestStatus(request.id, "descartado");
      onDone({ ...request, status: "descartado" });
      toast.ok(tr("Solicitud descartada."));
    });
  return (
    <div className="space-y-2 pt-2">
      <Select aria-label={tr("Asignar a")} value={value} onChange={(e) => setValue(e.target.value)} className="h-9 w-full text-xs">
        <option value="">{tr("Asignar a…")}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === request.suggested_contact_id ? tr(" (sugerido)") : ""}
          </option>
        ))}
      </Select>
      <div className="flex gap-2">
        <Button size="sm" className="flex-1" disabled={pending || !value} onClick={assign}>{pending ? tr("Guardando…") : tr("Asignar vendedor")}</Button>
        <Button size="sm" variant="secondary" disabled={pending} onClick={discard}>{tr("Descartar")}</Button>
      </div>
    </div>
  );
}

/** Elegir una plantilla aprobada, llenar sus datos y ver cómo le llegará al cliente (ADR-125). */
function TemplatePicker({ templates, onSend }: { templates: InboxTemplate[]; onSend: (t: InboxTemplate, params: string[]) => Promise<void> }) {
  const tr = useTr(WHATSAPP);
  const [id, setId] = useState<string>(templates[0]?.id ?? "");
  const [params, setParams] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const t = templates.find((x) => x.id === id) ?? null;
  const slots = t ? templateSlots(t.body) : 0;
  const ready = !!t && Array.from({ length: slots }, (_, i) => (params[i] ?? "").trim()).every(Boolean);
  if (templates.length === 0) {
    return (
      <div className="space-y-3 text-sm">
        <p className="text-ink">{tr("No hay plantillas aprobadas para este número.")}</p>
        <p className="text-ink-muted">{tr("Créalas en Configuración → Plantillas. Meta las revisa y, cuando las aprueba, aparecen aquí.")}</p>
        <Link href="/whatsapp/configuracion?tab=plantillas" className="inline-flex rounded-lg border border-(--border-card) px-3 py-1.5 text-xs text-ink hover:bg-(--surface-subtle)">{tr("Ir a Plantillas")}</Link>
      </div>
    );
  }
  return (
    <div className="space-y-4 text-sm">
      <p className="text-xs text-ink-muted">{tr("Meta cobra cada plantilla enviada; las de marketing cuestan más que las de utilidad.")}</p>
      <ul className="space-y-1.5">
        {templates.map((x) => (
          <li key={x.id}>
            <button
              type="button"
              onClick={() => { setId(x.id); setParams([]); }}
              className={cn("w-full rounded-xl border px-3 py-2 text-left", x.id === id ? "border-(--maya-neutral-black) bg-(--surface-canvas)" : "border-(--border-card) hover:bg-(--surface-canvas)")}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-ink">{x.name.replace(/_/g, " ")}</span>
                <span className="shrink-0 rounded-full bg-(--surface-subtle) px-2 py-0.5 text-[11px] text-ink-muted">{x.category === "MARKETING" ? tr("Marketing") : x.category === "UTILITY" ? tr("Utilidad") : x.category}</span>
              </span>
              <span className="mt-0.5 line-clamp-2 block text-xs text-ink-muted">{x.body}</span>
            </button>
          </li>
        ))}
      </ul>
      {t && slots > 0 && (
        <div className="space-y-2">
          <p className="text-xs uppercase tracking-[0.1em] text-ink-muted">{tr("Datos de la plantilla")}</p>
          {Array.from({ length: slots }, (_, i) => (
            <label key={i} className="block">
              <span className="text-xs text-ink-muted">{`{{${i + 1}}}`}</span>
              <input
                value={params[i] ?? ""}
                onChange={(e) => setParams((p) => { const n = [...p]; n[i] = e.target.value.replace(/[\n\t]/g, " "); return n; })}
                className="mt-0.5 h-9 w-full rounded-lg border border-(--border-card) px-3 text-sm text-ink outline-none focus:border-(--maya-neutral-black)"
              />
            </label>
          ))}
        </div>
      )}
      {t && (
        <div>
          <p className="mb-1.5 text-xs uppercase tracking-[0.1em] text-ink-muted">{tr("Así le llega al cliente")}</p>
          <p className="whitespace-pre-wrap rounded-2xl rounded-tr-md bg-(--maya-warm-gray-1)/55 px-3 py-2 text-ink">{renderTemplate(t.body, params)}</p>
        </div>
      )}
      <Button
        className="w-full"
        disabled={!ready || sending}
        onClick={async () => {
          if (!t) return;
          setSending(true);
          await onSend(t, Array.from({ length: slots }, (_, i) => (params[i] ?? "").trim()));
          setSending(false);
        }}
      >
        {sending ? tr("Enviando…") : tr("Enviar plantilla")}
      </Button>
    </div>
  );
}
