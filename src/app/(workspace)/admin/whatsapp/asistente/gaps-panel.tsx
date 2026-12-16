"use client";

import { useMemo, useState, useTransition } from "react";
import { Badge, Button, Card, Drawer, EmptyState, Field, Input, Select, Textarea, useToast } from "@/components/ui";
import { AI_LIMITS, KNOWLEDGE_CATEGORIES } from "@/lib/validation/bot-ai";
import { saveKnowledge, setGapStatus } from "./actions";
import type { GapRow, KnowledgeRow } from "./types";
import { useTr } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";
import { dateFormat } from "@/lib/i18n/format";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const dateFmt = dateFormat({ day: "2-digit", month: "short", timeZone: "America/Mexico_City" });

type Group = { key: string; question: string; ids: string[]; count: number; last: string; reasons: string[] };

/**
 * Preguntas que el asistente no supo contestar, agrupadas cuando se parecen. Cada grupo se resuelve creando una
 * ficha de conocimiento (y la próxima vez ya contesta) o se descarta.
 */
export function GapsPanel({ rows, onKnowledge, onChange }: { rows: GapRow[]; onKnowledge: (row: KnowledgeRow) => void; onChange: (ids: string[], status: GapRow["status"]) => void }) {
  const tr = useTr(WHATSAPP);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [draft, setDraft] = useState<{ group: Group; category: string; title: string; content: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const r of rows.filter((x) => x.status === "nuevo")) {
      const key = norm(r.question).split(" ").filter((w) => w.length > 3).slice(0, 6).sort().join(" ") || norm(r.question);
      const g = map.get(key) ?? { key, question: r.question, ids: [], count: 0, last: r.created_at, reasons: [] };
      g.ids.push(r.id);
      g.count++;
      if (r.created_at > g.last) g.last = r.created_at;
      if (r.reason && !g.reasons.includes(r.reason) && g.reasons.length < 3) g.reasons.push(r.reason);
      map.set(key, g);
    }
    return [...map.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));
  }, [rows]);

  const dismiss = (g: Group) =>
    start(async () => {
      const res = await setGapStatus(g.ids, "descartado");
      if (!res.ok) return void toast.error(res.error);
      onChange(g.ids, "descartado");
      toast.ok("Pregunta descartada");
    });

  const createCard = () =>
    start(async () => {
      if (!draft) return;
      setError(null);
      const res = await saveKnowledge({ category: draft.category, title: draft.title, content: draft.content, questions: [draft.group.question], keywords: [], is_active: true });
      if (!res.ok) return void setError(res.error);
      const id = res.data!.id;
      await setGapStatus(draft.group.ids, "resuelto", id);
      onKnowledge({ id, category: draft.category, title: draft.title.trim(), content: draft.content.trim(), questions: [draft.group.question], keywords: [], is_active: true, position: 9999, updated_at: new Date().toISOString() });
      onChange(draft.group.ids, "resuelto");
      toast.ok(tr("Ficha creada: el asistente ya puede contestarla"));
      setDraft(null);
    });

  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-xs text-(--ink-muted)">
        {tr("Cuando el asistente no encuentra la respuesta, te pasa la conversación y apunta la pregunta aquí (sin datos de la persona). Crea la ficha con la respuesta correcta y la próxima vez contesta solo.")}
      </p>
      {groups.length ? (
        <div className="space-y-2">
          {groups.map((g) => (
            <Card key={g.key} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-(--ink)">{g.question}</p>
                <p className="mt-0.5 text-xs text-(--ink-muted)">
                  {g.count > 1 ? `${g.count} veces · ` : ""}última {dateFmt.format(new Date(g.last))}
                  {g.reasons.length ? ` · ${g.reasons.join(" / ")}` : ""}
                </p>
              </div>
              {g.count > 1 && <Badge tone="warning">{g.count}</Badge>}
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => dismiss(g)}>{tr("Descartar")}</Button>
                <Button size="sm" disabled={pending} onClick={() => { setError(null); setDraft({ group: g, category: "otros", title: g.question.slice(0, AI_LIMITS.title), content: "" }); }}>{tr("Crear ficha")}</Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState title={tr("Sin preguntas pendientes")} description={tr("Aquí aparecerá lo que el asistente no supo contestar.")} />
      )}

      {draft && (
        <Drawer flush
          open
          onClose={() => setDraft(null)}
          title={tr("Nueva ficha de conocimiento")}
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDraft(null)}>{tr("Regresar")}</Button>
              <Button disabled={pending || !draft.title.trim() || !draft.content.trim()} onClick={createCard}>{pending ? "Guardando…" : "Crear y activar"}</Button>
            </div>
          }
        >
          <div className="space-y-4 px-6 py-5">
            {error && <p className="rounded-xl bg-danger/5 px-3 py-2 text-xs text-danger">{error}</p>}
            <p className="rounded-xl bg-(--surface-subtle) px-3 py-2 text-xs text-(--ink)">Pregunta: «{draft.group.question}»</p>
            <Field label={tr("Categoría")} htmlFor="gap-cat">
              <Select id="gap-cat" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
                {KNOWLEDGE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </Select>
            </Field>
            <Field label={tr("Tema")} htmlFor="gap-title"><Input id="gap-title" maxLength={AI_LIMITS.title} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
            <Field label={tr("Respuesta")} htmlFor="gap-content" hint={tr("Lo que el asistente debe contestar. Sin precios ni datos que cambien seguido.")}>
              <Textarea id="gap-content" rows={6} maxLength={AI_LIMITS.content} value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} />
            </Field>
          </div>
        </Drawer>
      )}
    </div>
  );
}
