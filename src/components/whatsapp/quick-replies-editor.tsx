"use client";

import { useState } from "react";
import { Button, HoldButton, Input, Switch, Textarea, useToast } from "@/components/ui";
import { realtimeClient } from "@/lib/realtime";
import { useTr } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

/**
 * WhatsApp → Configuración → Respuestas rápidas (ADR-125).
 * Textos guardados que se insertan en la caja del chat de la Bandeja con un clic.
 * RLS: crm.inbox.manage (Administrador de sistema y Marketing).
 */
export type QuickReplyRow = { id: string; title: string; body: string; position: number; is_active: boolean };

export function QuickRepliesEditor({ initial, ready }: { initial: QuickReplyRow[]; ready: boolean }) {
  const tr = useTr(WHATSAPP);
  const toast = useToast();
  const [rows, setRows] = useState(initial);
  const [draft, setDraft] = useState({ title: "", body: "" });
  const [busy, setBusy] = useState<string | null>(null);

  if (!ready) {
    return (
      <div className="rounded-(--radius-card) border border-(--border-card) bg-white p-6 text-sm text-ink-muted">
        {tr("Falta correr la migración de respuestas rápidas en Supabase (20261229090000_whatsapp_respuestas_rapidas.sql).")}
      </div>
    );
  }

  const add = async () => {
    const title = draft.title.trim(), body = draft.body.trim();
    if (!title || !body) return toast.error(tr("Escribe el nombre y el texto."));
    setBusy("new");
    const { data, error } = await realtimeClient()
      .from("whatsapp_quick_replies")
      .insert({ title: title.slice(0, 60), body, position: (rows.at(-1)?.position ?? 0) + 1 })
      .select("id, title, body, position, is_active")
      .single();
    setBusy(null);
    if (error || !data) return toast.error(tr("No se pudo guardar. Intenta de nuevo."));
    setRows((r) => [...r, data as QuickReplyRow]);
    setDraft({ title: "", body: "" });
    toast.ok(tr("Respuesta rápida agregada."));
  };

  const save = async (row: QuickReplyRow, patch: Partial<QuickReplyRow>) => {
    const next = { ...row, ...patch };
    if (!next.title.trim() || !next.body.trim()) return toast.error(tr("Escribe el nombre y el texto."));
    setBusy(row.id);
    const { error } = await realtimeClient()
      .from("whatsapp_quick_replies")
      .update({ title: next.title.trim().slice(0, 60), body: next.body.trim(), is_active: next.is_active, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    setBusy(null);
    if (error) return toast.error(tr("No se pudo guardar. Intenta de nuevo."));
    setRows((r) => r.map((x) => (x.id === row.id ? next : x)));
    if (!("is_active" in patch)) toast.ok(tr("Guardado."));
  };

  const remove = async (row: QuickReplyRow) => {
    const { error } = await realtimeClient().from("whatsapp_quick_replies").delete().eq("id", row.id);
    if (error) return toast.error(tr("No se pudo borrar."));
    setRows((r) => r.filter((x) => x.id !== row.id));
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <div className="space-y-3">
        {rows.length === 0 && <p className="rounded-(--radius-card) border border-(--border-card) bg-white p-6 text-sm text-ink-muted">{tr("Aún no hay respuestas rápidas.")}</p>}
        {rows.map((r) => (
          <ReplyCard key={r.id} row={r} busy={busy === r.id} onSave={(p) => save(r, p)} onRemove={() => remove(r)} />
        ))}
      </div>
      <div className="h-fit space-y-3 rounded-(--radius-card) border border-(--border-card) bg-white p-6">
        <p className="text-xs uppercase tracking-[0.1em] text-ink-muted">{tr("Nueva respuesta rápida")}</p>
        <Input aria-label={tr("Nombre")} placeholder={tr("Nombre, p. ej. Dirección del showroom")} value={draft.title} maxLength={60} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} />
        <Textarea aria-label={tr("Texto")} placeholder={tr("El texto que se pondrá en el chat")} rows={5} value={draft.body} onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))} />
        <Button onClick={add} disabled={busy === "new"}>{busy === "new" ? tr("Guardando…") : tr("Agregar")}</Button>
        <p className="text-xs text-ink-muted">{tr("En la Bandeja, el botón «Rápidas» pone el texto en la caja; lo puedes ajustar antes de enviarlo.")}</p>
      </div>
    </div>
  );
}

function ReplyCard({ row, busy, onSave, onRemove }: { row: QuickReplyRow; busy: boolean; onSave: (p: Partial<QuickReplyRow>) => void; onRemove: () => void }) {
  const tr = useTr(WHATSAPP);
  const [title, setTitle] = useState(row.title);
  const [body, setBody] = useState(row.body);
  const dirty = title !== row.title || body !== row.body;
  return (
    <div className="space-y-2 rounded-(--radius-card) border border-(--border-card) bg-white p-5">
      <div className="flex items-center gap-3">
        <Input aria-label={tr("Nombre")} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} className="flex-1" />
        <Switch checked={row.is_active} onChange={(v: boolean) => onSave({ is_active: v })} label={tr("Activa")} />
      </div>
      <Textarea aria-label={tr("Texto")} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={!dirty || busy} onClick={() => onSave({ title, body })}>{busy ? tr("Guardando…") : tr("Guardar")}</Button>
        <HoldButton onConfirm={onRemove} className="ml-auto">{tr("Mantén para borrar")}</HoldButton>
      </div>
    </div>
  );
}
