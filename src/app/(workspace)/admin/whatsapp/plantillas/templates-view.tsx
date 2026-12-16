"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, Drawer, EmptyRow, Field, Input, Select, Table, TD, TH, THead, TR, Textarea, cn, useConfirm, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { dateFormat } from "@/lib/i18n/format";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";
import { createTemplate, deleteTemplate, syncTemplates, type NewTemplate } from "./actions";
import { CATEGORY_LABEL, LANGUAGE_LABEL, STATUS_LABEL, TEMPLATE_SELECT, fillExamples, slugName, variableCount, type TemplateRow } from "./shared";

const whenFmt = dateFormat({ day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });

/** Plantillas de WhatsApp: lista con su estado en Meta, alta y borrado. */
export function TemplatesView({ initialRows }: { initialRows: TemplateRow[] }) {
  const tr = useTr(WHATSAPP);
  const tl = useTrLoose(WHATSAPP);
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState(initialRows);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [syncing, startSync] = useTransition();

  const sortRows = (list: TemplateRow[]) => [...list].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const upsert = (row: TemplateRow) => {
    setRows((list) => sortRows(list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [row, ...list]));
    setFlash((s) => new Set([...s, row.id]));
  };

  // Tiempo real (§11): solo la plantilla que cambió.
  useRealtime<Record<string, unknown>>(
    ["whatsapp:templates:all"],
    async ({ op, record, old }) => {
      const id = (record?.id ?? old?.id) as string | undefined;
      if (!id) return;
      if (op === "DELETE") return void setRows((l) => l.filter((r) => r.id !== id));
      const { data } = await realtimeClient().from("whatsapp_templates").select(TEMPLATE_SELECT).eq("id", id).maybeSingle();
      if (data) upsert(data as unknown as TemplateRow);
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("whatsapp_templates").select(TEMPLATE_SELECT).order("created_at", { ascending: false });
        if (data) setRows(data as unknown as TemplateRow[]);
      },
    },
  );

  const sync = () =>
    startSync(async () => {
      const r = await syncTemplates();
      if (r.ok) toast.ok(tr("Estados actualizados desde Meta."));
      else toast.error(r.error);
    });

  const remove = async (t: TemplateRow) => {
    const ok = await confirm({
      title: tr("¿Borrar la plantilla «{name}»?", { name: t.name }),
      body: tr("Se borra también en Meta. Si estaba aprobada, ese nombre no se puede volver a usar durante 30 días."),
      confirmLabel: tr("Borrar"),
      tone: "danger",
    });
    if (!ok) return;
    const r = await deleteTemplate(t.id);
    if (!r.ok) return void toast.error(r.error);
    setOpenId(null);
    setRows((l) => l.filter((x) => x.id !== t.id));
    toast.ok(tr("Plantilla borrada."));
  };

  const current = rows.find((r) => r.id === openId) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-xs text-ink-muted">
          {tr("Mensajes aprobados por Meta para escribirle a alguien cuando pasaron más de 24 horas desde su último mensaje. Meta cobra cada envío; las de marketing cuestan más.")}
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" disabled={syncing} onClick={sync}>
            {syncing ? "…" : tr("Actualizar estados")}
          </Button>
          <Button size="sm" onClick={() => setCreating(true)}>
            {tr("Nueva plantilla")}
          </Button>
        </div>
      </div>

      <Table>
        <THead>
          <tr>
            <TH>{tr("Nombre")}</TH>
            <TH>{tr("Tipo")}</TH>
            <TH>{tr("Texto")}</TH>
            <TH>{tr("Estado")}</TH>
            <TH>{tr("Actualizada")}</TH>
          </tr>
        </THead>
        <tbody>
          {rows.length === 0 && <EmptyRow colSpan={5}>{tr("Aún no hay plantillas. Crea una o usa «Actualizar estados» para traer las que ya existen en Meta.")}</EmptyRow>}
          {rows.map((t) => {
            const st = STATUS_LABEL[t.status] ?? { label: t.status, tone: "neutral" as const };
            return (
              <TR
                key={t.id}
                onClick={() => setOpenId(t.id)}
                className={cn("cursor-pointer", flash.has(t.id) && "maya-row-flash")}
                onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(t.id); return n; })}
              >
                <TD>
                  <p className="font-mono text-xs text-ink">{t.name}</p>
                  <p className="text-xs text-ink-muted">{tl(LANGUAGE_LABEL[t.language] ?? t.language)}</p>
                </TD>
                <TD className="text-sm">{tl(CATEGORY_LABEL[t.category] ?? t.category)}</TD>
                <TD className="max-w-96 truncate text-sm">{t.body || "—"}</TD>
                <TD><Badge tone={st.tone}>{tl(st.label)}</Badge></TD>
                <TD className="whitespace-nowrap text-xs text-ink-muted">{whenFmt.format(new Date(t.updated_at))}</TD>
              </TR>
            );
          })}
        </tbody>
      </Table>

      <Drawer flush open={creating} onClose={() => setCreating(false)} title={tr("Nueva plantilla")} width="max-w-xl">
        {creating && <CreateForm onDone={() => setCreating(false)} />}
      </Drawer>

      <Drawer flush open={!!current} onClose={() => setOpenId(null)} title={current?.name ?? ""} width="max-w-lg">
        {current && (
          <div className="space-y-5 px-6 py-5 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge tone={(STATUS_LABEL[current.status] ?? { tone: "neutral" }).tone}>{tl((STATUS_LABEL[current.status] ?? { label: current.status }).label)}</Badge>
              <Badge>{tl(CATEGORY_LABEL[current.category] ?? current.category)}</Badge>
              <Badge>{tl(LANGUAGE_LABEL[current.language] ?? current.language)}</Badge>
            </div>
            {current.status === "REJECTED" && (
              <Alert tone="danger">
                {tr("Meta la rechazó")}
                {current.rejected_reason ? ` (${current.rejected_reason})` : ""}. {tr("Corrige el texto y créala con otro nombre.")}
              </Alert>
            )}
            <Preview body={fillExamples(current.body, current.examples)} buttons={current.buttons} />
            {current.examples.length > 0 && (
              <p className="text-xs text-ink-muted">
                {tr("Ejemplos de los huecos:")} {current.examples.map((e, i) => `{{${i + 1}}} ${e}`).join(" · ")}
              </p>
            )}
            <div className="flex justify-end border-t border-card-border pt-4">
              <Button size="sm" variant="danger" onClick={() => void remove(current)}>
                {tr("Borrar")}
              </Button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}

function Preview({ body, buttons }: { body: string; buttons: string[] }) {
  return (
    <div className="rounded-xl bg-surface-subtle p-4">
      <div className="w-fit max-w-[90%] whitespace-pre-line break-words rounded-2xl rounded-tl-sm bg-surface px-3.5 py-2.5 leading-relaxed text-ink shadow-sm">{body || "—"}</div>
      {buttons.length > 0 && (
        <div className="mt-1.5 max-w-[90%] space-y-1">
          {buttons.map((b, i) => (
            <div key={i} className="rounded-xl bg-surface py-2 text-center text-sm font-medium text-info shadow-sm">{b}</div>
          ))}
        </div>
      )}
    </div>
  );
}

function CreateForm({ onDone }: { onDone: () => void }) {
  const tr = useTr(WHATSAPP);
  const tl = useTrLoose(WHATSAPP);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<NewTemplate["category"]>("MARKETING");
  const [language, setLanguage] = useState("es_MX");
  const [body, setBody] = useState("");
  const [examples, setExamples] = useState<string[]>([]);
  const [buttons, setButtons] = useState<string[]>([]);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const name = slugName(title);
  const count = useMemo(() => variableCount(body), [body]);

  const addVariable = () => {
    const tag = `{{${count + 1}}}`;
    const el = bodyRef.current;
    const at = el ? el.selectionStart : body.length;
    setBody(body.slice(0, at) + tag + body.slice(at));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + tag.length, at + tag.length);
    });
  };

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await createTemplate({
        name,
        category,
        language,
        body: body.trim(),
        examples: Array.from({ length: count }, (_, i) => (examples[i] ?? "").trim()),
        buttons: buttons.map((b) => b.trim()).filter(Boolean),
      });
      if (!r.ok) return void setError(r.error);
      toast.ok(tr("Plantilla enviada a Meta. Suele aprobarse en minutos u horas."));
      onDone();
    });

  return (
    <form
      className="space-y-4 px-6 py-5 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Field label={tr("Nombre")} htmlFor="tpl-name" hint={name ? tr("Se guarda como {name}", { name }) : tr("Solo para identificarla; el cliente no lo ve.")}>
        <Input id="tpl-name" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} placeholder={tr("Seguimiento de cotización")} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Tipo")} htmlFor="tpl-cat" hint={category === "UTILITY" ? tr("Avisos de algo que ya pidió el cliente (cotización, pedido). Más barata.") : tr("Seguimiento, promociones o reactivar un contacto.")}>
          <Select id="tpl-cat" value={category} onChange={(e) => setCategory(e.target.value as NewTemplate["category"])} className="h-10">
            <option value="MARKETING">{tl("Marketing")}</option>
            <option value="UTILITY">{tl("Servicio")}</option>
          </Select>
        </Field>
        <Field label={tr("Idioma")} htmlFor="tpl-lang">
          <Select id="tpl-lang" value={language} onChange={(e) => setLanguage(e.target.value)} className="h-10">
            {Object.entries(LANGUAGE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {tl(v)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label={tr("Texto del mensaje")} htmlFor="tpl-body" hint={tr("Usa huecos como {{1}} para el nombre u otros datos. No puede empezar ni terminar con un hueco.")}>
        <Textarea id="tpl-body" ref={bodyRef} rows={5} maxLength={1024} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <div className="-mt-2 flex items-center justify-between text-xs text-ink-muted">
        <Button type="button" size="sm" variant="ghost" onClick={addVariable} disabled={count >= 10}>
          {tr("Agregar hueco")}
        </Button>
        <span className="tabular">{body.length}/1024</span>
      </div>
      {count > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-ink-muted">{tr("Ejemplo para cada hueco (Meta los pide para revisarla):")}</p>
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="grid grid-cols-[48px_1fr] items-center gap-2">
              <span className="font-mono text-xs text-ink-muted">{`{{${i + 1}}}`}</span>
              <Input
                aria-label={tr("Ejemplo del hueco {n}", { n: String(i + 1) })}
                value={examples[i] ?? ""}
                maxLength={200}
                onChange={(e) => setExamples((x) => { const n = [...x]; n[i] = e.target.value; return n; })}
              />
            </div>
          ))}
        </div>
      )}
      <div className="space-y-2">
        <p className="text-xs text-ink-muted">{tr("Botones de respuesta rápida (opcional, máx. 3):")}</p>
        {buttons.map((b, i) => (
          <div key={i} className="flex gap-2">
            <Input aria-label={tr("Botón {n}", { n: String(i + 1) })} value={b} maxLength={25} onChange={(e) => setButtons((x) => x.map((v, j) => (j === i ? e.target.value : v)))} />
            <Button type="button" size="sm" variant="ghost" onClick={() => setButtons((x) => x.filter((_, j) => j !== i))}>
              {tr("Quitar")}
            </Button>
          </div>
        ))}
        {buttons.length < 3 && (
          <Button type="button" size="sm" variant="secondary" onClick={() => setButtons((x) => [...x, ""])}>
            {tr("Agregar botón")}
          </Button>
        )}
      </div>
      <div className="space-y-1.5">
        <p className="text-xs text-ink-muted">{tr("Vista previa")}</p>
        <Preview body={fillExamples(body, examples)} buttons={buttons.filter((b) => b.trim())} />
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex justify-end gap-2 border-t border-card-border pt-4">
        <Button type="button" size="sm" variant="ghost" onClick={onDone} disabled={pending}>
          {tr("Cancelar")}
        </Button>
        <Button type="submit" size="sm" disabled={pending || !name || !body.trim()}>
          {pending ? "…" : tr("Enviar a Meta")}
        </Button>
      </div>
    </form>
  );
}
