"use client";

import { useMemo, useState, useTransition } from "react";
import { Badge, Button, Card, Drawer, EmptyState, Field, HoldButton, Input, SearchField, Select, Switch, Textarea, cn, useToast } from "@/components/ui";
import { AI_LIMITS, KNOWLEDGE_CATEGORIES, toList } from "@/lib/validation/bot-ai";
import { deleteKnowledge, saveKnowledge } from "./actions";
import type { KnowledgeRow } from "./types";
import { useTr } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

const catLabel = (c: string) => KNOWLEDGE_CATEGORIES.find((k) => k.value === c)?.label ?? c;
const isPending = (k: { content: string }) => /PENDIENTE/i.test(k.content);

type Draft = { id?: string; category: string; title: string; content: string; questions: string; keywords: string; is_active: boolean };
const blank: Draft = { category: "empresa", title: "", content: "", questions: "", keywords: "", is_active: true };

export function KnowledgePanel({ rows, onChange }: { rows: KnowledgeRow[]; onChange: (row: KnowledgeRow | { id: string; deleted: true }) => void }) {
  const tr = useTr(WHATSAPP);
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<string>("todas");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (cat === "todas" || (cat === "pendientes" ? isPending(r) : r.category === cat)) &&
        (!q || [r.title, r.content, ...r.questions, ...r.keywords].some((s) => s.toLowerCase().includes(q))),
    );
  }, [rows, query, cat]);
  const pendingCount = rows.filter(isPending).length;

  const open = (r?: KnowledgeRow) => {
    setError(null);
    setDraft(
      r
        ? { id: r.id, category: r.category, title: r.title, content: r.content, questions: r.questions.join("\n"), keywords: r.keywords.join(", "), is_active: r.is_active }
        : { ...blank, category: cat !== "todas" && cat !== "pendientes" ? cat : "empresa" },
    );
  };

  const save = () =>
    draft &&
    start(async () => {
      const res = await saveKnowledge({ ...draft, questions: draft.questions, keywords: draft.keywords });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const id = res.data!.id;
      onChange({
        id,
        category: draft.category,
        title: draft.title.trim(),
        content: draft.content.trim(),
        questions: toList(draft.questions),
        keywords: toList(draft.keywords),
        is_active: draft.is_active,
        position: rows.find((r) => r.id === id)?.position ?? rows.length + 1,
        updated_at: new Date().toISOString(),
      });
      toast.ok(draft.id ? "Tema actualizado" : "Tema agregado");
      setDraft(null);
    });

  const toggle = (r: KnowledgeRow, v: boolean) =>
    start(async () => {
      onChange({ ...r, is_active: v });
      const res = await saveKnowledge({ ...r, is_active: v });
      if (!res.ok) {
        onChange(r);
        toast.error(res.error);
      }
    });

  const remove = (id: string) =>
    start(async () => {
      const res = await deleteKnowledge(id);
      if (!res.ok) return void toast.error(res.error);
      onChange({ id, deleted: true });
      toast.ok("Tema eliminado");
      setDraft(null);
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SearchField label={tr("Buscar en el conocimiento")} value={query} onChange={setQuery} placeholder={tr("Buscar tema, pregunta o palabra…")} />
        <div className="flex flex-wrap gap-1.5">
          {[{ value: "todas", label: "Todas" }, ...KNOWLEDGE_CATEGORIES, ...(pendingCount ? [{ value: "pendientes", label: `Pendientes · ${pendingCount}` }] : [])].map((c) => (
            <button
              key={c.value}
              type="button"
              onClick={() => setCat(c.value)}
              className={cn(
                "h-8 rounded-full px-3 text-xs font-medium transition-colors",
                cat === c.value ? "bg-(--maya-neutral-black) text-white" : "bg-(--surface-subtle) text-(--ink-muted) hover:text-(--ink)",
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
        <Button size="sm" className="ml-auto" onClick={() => open()}>
          {tr("Agregar tema")}
        </Button>
      </div>

      {pendingCount > 0 && cat !== "pendientes" && (
        <p className="rounded-xl border border-warning/25 bg-warning/10 px-4 py-2.5 text-xs text-(--ink)">
          Hay {pendingCount} {pendingCount === 1 ? "tema" : "temas"} con información PENDIENTE (apagados). Mientras falten, si un cliente pregunta por eso el asistente te pedirá ayuda.
        </p>
      )}

      {filtered.length === 0 ? (
        <EmptyState title={tr("Sin temas")} description={query ? tr("Nada coincide con la búsqueda.") : tr("Agrega lo que el asistente debe saber responder.")} />
      ) : (
        <div className="maya-stagger grid gap-3 md:grid-cols-2">
          {filtered.map((r) => (
            <Card key={r.id} className={cn("group flex flex-col gap-2 p-4 transition-shadow hover:shadow-md", !r.is_active && "opacity-60")}>
              <div className="flex items-start justify-between gap-3">
                <button type="button" onClick={() => open(r)} className="min-w-0 text-left">
                  <p className="truncate text-sm font-medium text-(--ink) group-hover:underline">{r.title}</p>
                  <p className="mt-0.5 flex flex-wrap gap-1.5">
                    <Badge>{catLabel(r.category)}</Badge>
                    {isPending(r) && <Badge tone="warning">{tr("Pendiente")}</Badge>}
                  </p>
                </button>
                <Switch size="sm" checked={r.is_active} onChange={(v) => toggle(r, v)} disabled={pending || (isPending(r) && !r.is_active)} label={r.is_active ? tr("Activo") : tr("Apagado")} />
              </div>
              <p className="line-clamp-3 text-xs text-(--ink-muted)">{r.content}</p>
              {r.questions.length > 0 && <p className="truncate text-xs text-(--ink-muted)/80">Preguntas: {r.questions.join(" · ")}</p>}
            </Card>
          ))}
        </div>
      )}

      <Drawer flush
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? tr("Editar tema") : "Nuevo tema"}
        footer={
          draft && (
            <div className="flex items-center justify-between gap-2">
              {draft.id ? (
                <HoldButton onConfirm={() => remove(draft.id!)} disabled={pending}>
                  {tr("Mantén para eliminar")}
                </HoldButton>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setDraft(null)}>
                  {tr("Cancelar")}
                </Button>
                <Button onClick={save} disabled={pending}>
                  {pending ? "Guardando…" : "Guardar"}
                </Button>
              </div>
            </div>
          )
        }
      >
        {draft && (
          <div className="space-y-4 p-6">
            <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
              <Field label={tr("Tema")} htmlFor="kb-title">
                <Input id="kb-title" value={draft.title} maxLength={AI_LIMITS.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder={tr("Ej. Dirección del showroom")} />
              </Field>
              <Field label={tr("Categoría")} htmlFor="kb-cat">
                <Select id="kb-cat" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
                  {KNOWLEDGE_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label={tr("Lo que debe saber")} htmlFor="kb-content" hint={tr("{content}/{content2} · Escríbelo como se lo explicarías a alguien nuevo del equipo. El asistente lo dice con sus palabras.", { content: draft.content.length, content2: AI_LIMITS.content })}>
              <Textarea id="kb-content" rows={8} value={draft.content} maxLength={AI_LIMITS.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} />
            </Field>
            <Field label={tr("Preguntas parecidas")} htmlFor="kb-q" hint={tr("Una por renglón: cómo lo preguntan los clientes. Ayuda a reconocer el tema aunque lo escriban distinto.")}>
              <Textarea id="kb-q" rows={4} value={draft.questions} onChange={(e) => setDraft({ ...draft, questions: e.target.value })} placeholder={"¿Dónde están?\n¿Tienen showroom?"} />
            </Field>
            <Field label={tr("Palabras clave")} htmlFor="kb-k" hint={tr("Separadas por coma. Sirven para buscar y ordenar los temas.")}>
              <Input id="kb-k" value={draft.keywords} onChange={(e) => setDraft({ ...draft, keywords: e.target.value })} placeholder="dirección, ubicación, showroom" />
            </Field>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-(--surface-subtle) px-4 py-3">
              <span className="text-sm text-(--ink)">{draft.is_active ? tr("Activo: el asistente lo usa") : tr("Apagado: el asistente no lo usa")}</span>
              <Switch checked={draft.is_active} onChange={(v) => setDraft({ ...draft, is_active: v })} label={tr("Activo")} />
            </div>
            {isPending(draft) && draft.is_active && <p className="text-xs text-warning">{tr("Reemplaza «PENDIENTE» con la información real para poder activarlo.")}</p>}
            {error && <p className="text-sm text-danger">{error}</p>}
          </div>
        )}
      </Drawer>
    </div>
  );
}
