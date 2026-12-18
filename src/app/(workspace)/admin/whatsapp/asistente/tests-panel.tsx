"use client";

import { useState, useTransition } from "react";
import { Alert, Badge, Button, Card, cn, Drawer, EmptyState, Field, FieldError, HoldButton, Input, Select, Switch, Textarea, useToast } from "@/components/ui";
import { formatTranscript, parseTranscript, toList } from "@/lib/validation/bot-ai";
import { deleteExample, runTest, saveExample } from "./actions";
import type { ExampleRow, Expectations } from "./types";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";
import { intlLocale } from "@/lib/i18n/format";

type Tri = "" | "si" | "no";
const toTri = (v?: boolean): Tri => (v === true ? "si" : v === false ? "no" : "");
const fromTri = (v: Tri) => (v === "si" ? true : v === "no" ? false : undefined);

type Draft = {
  id?: string;
  title: string;
  transcript: string;
  humano: Tri;
  registrar: Tri;
  proveedor: Tri;
  noDecir: string;
  decir: string;
  is_active: boolean;
};

const EXPECT_LABELS: { key: "humano" | "registrar" | "proveedor"; label: string }[] = [
  { key: "registrar", label: "Registra al prospecto" },
  { key: "humano", label: "Pide ayuda a una persona" },
  { key: "proveedor", label: "Lo identifica como proveedor" },
];

function describe(e: Expectations) {
  const out: string[] = [];
  if (e.debe_registrar === true) out.push("Registra");
  if (e.debe_registrar === false) out.push("No registra aún");
  if (e.debe_pasar_a_humano === true) out.push("Pasa a persona");
  if (e.debe_pasar_a_humano === false) out.push("No pasa a persona");
  if (e.debe_registrar_proveedor) out.push("Proveedor");
  if (e.no_debe_decir?.length) out.push(`No dice: ${e.no_debe_decir.join(", ")}`);
  if (e.debe_decir?.length) out.push(`Dice: ${e.debe_decir.join(", ")}`);
  return out;
}

export function TestsPanel({ rows, onChange }: { rows: ExampleRow[]; onChange: (row: ExampleRow | { id: string; deleted: true }) => void }) {
  const tr = useTr(WHATSAPP);
  const tl = useTrLoose(WHATSAPP);
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const [detail, setDetail] = useState<ExampleRow | null>(null);

  const passed = rows.filter((r) => r.is_active && r.last_result?.ok).length;
  const failed = rows.filter((r) => r.is_active && r.last_result && !r.last_result.ok).length;
  const active = rows.filter((r) => r.is_active);

  const run = async (r: ExampleRow) => {
    setRunning((s) => new Set(s).add(r.id));
    const res = await runTest(r.id);
    setRunning((s) => {
      const n = new Set(s);
      n.delete(r.id);
      return n;
    });
    if (!res.ok) {
      toast.error(res.error);
      return false;
    }
    const d = res.data!;
    onChange({ ...r, last_result: { ok: d.ok, problems: d.problems, reply: d.reply, outcome: d.outcome, transcript: d.transcript }, last_run_at: new Date().toISOString() });
    return true;
  };

  const runAll = async () => {
    // Una por una para no saturar la API y ver avanzar la lista.
    for (const r of active) if (!(await run(r))) break;
    toast.info("Pruebas terminadas");
  };

  const open = (r?: ExampleRow) => {
    setError(null);
    setDraft(
      r
        ? {
            id: r.id,
            title: r.title,
            transcript: formatTranscript(r.messages),
            humano: toTri(r.expectations.debe_pasar_a_humano),
            registrar: toTri(r.expectations.debe_registrar),
            proveedor: toTri(r.expectations.debe_registrar_proveedor),
            noDecir: (r.expectations.no_debe_decir ?? []).join(", "),
            decir: (r.expectations.debe_decir ?? []).join(", "),
            is_active: r.is_active,
          }
        : { title: "", transcript: "Cliente: ", humano: "", registrar: "", proveedor: "", noDecir: "", decir: "", is_active: true },
    );
  };

  const save = () =>
    draft &&
    start(async () => {
      const messages = parseTranscript(draft.transcript);
      const expectations: Expectations = {
        debe_pasar_a_humano: fromTri(draft.humano),
        debe_registrar: fromTri(draft.registrar),
        debe_registrar_proveedor: fromTri(draft.proveedor),
        no_debe_decir: toList(draft.noDecir),
        debe_decir: toList(draft.decir),
      };
      const res = await saveExample({ id: draft.id, title: draft.title, messages, expectations, is_active: draft.is_active });
      if (!res.ok) return void setError(res.error);
      const prev = rows.find((r) => r.id === res.data!.id);
      onChange({
        id: res.data!.id,
        title: draft.title.trim(),
        messages,
        expectations,
        is_active: draft.is_active,
        last_result: prev?.last_result ?? null,
        last_run_at: prev?.last_run_at ?? null,
        position: prev?.position ?? rows.length + 1,
      });
      toast.ok("Prueba guardada");
      setDraft(null);
    });

  const remove = (id: string) =>
    start(async () => {
      const res = await deleteExample(id);
      if (!res.ok) return void toast.error(res.error);
      onChange({ id, deleted: true });
      setDraft(null);
    });

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-(--ink)">{tr("Pruebas de comportamiento")}</p>
          <p className="text-xs text-(--ink-muted)">
            {tr("Conversaciones de ejemplo con lo que esperas que haga. Córrelas después de cambiar la configuración o el conocimiento para confirmar que nada se rompió.")}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <Badge tone="ok">{passed} bien</Badge>
          <Badge tone={failed ? "danger" : "neutral"}>{failed} con problemas</Badge>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => open()}>
            {tr("Agregar prueba")}
          </Button>
          <Button size="sm" onClick={runAll} disabled={!active.length || running.size > 0}>
            {running.size ? "Probando…" : "Probar todas"}
          </Button>
        </div>
      </Card>

      {rows.length === 0 ? (
        <EmptyState title={tr("Sin pruebas")} description={tr("Escribe una conversación de ejemplo y lo que el asistente debe hacer.")} />
      ) : (
        <div className="maya-stagger space-y-2">
          {rows.map((r) => {
            const res = r.last_result;
            const busy = running.has(r.id);
            return (
              <Card key={r.id} className={cn("flex flex-wrap items-center gap-3 p-4", !r.is_active && "opacity-60", busy && "maya-row-flash")}>
                <span
                  className={cn("size-2.5 shrink-0 rounded-full", busy ? "animate-pulse bg-info" : !res ? "bg-(--border-card)" : res.ok ? "bg-ok" : "bg-danger")}
                  aria-label={busy ? "Probando" : !res ? "Sin correr" : res.ok ? "Bien" : "Con problemas"}
                />
                <button type="button" onClick={() => open(r)} className="min-w-0 flex-1 text-left">
                  <p className="truncate text-sm font-medium text-(--ink) hover:underline">{r.title}</p>
                  <p className="truncate text-xs text-(--ink-muted)">{describe(r.expectations).map((d) => tl(d)).join(" · ") || tr("Sin expectativas")}</p>
                  {res && !res.ok && <FieldError className="mt-0.5">{res.problems.join(" · ")}</FieldError>}
                </button>
                {res && (
                  <Button variant="ghost" size="sm" onClick={() => setDetail(r)}>
                    {tr("Ver respuesta")}
                  </Button>
                )}
                <Button variant="secondary" size="sm" onClick={() => void run(r)} disabled={busy || running.size > 0}>
                  {busy ? "Probando…" : "Probar"}
                </Button>
              </Card>
            );
          })}
        </div>
      )}

      <Drawer flush open={!!detail} onClose={() => setDetail(null)} title={detail?.title ?? ""}>
        {detail?.last_result && (
          <div className="space-y-3 p-6">
            <p className="text-xs text-(--ink-muted)">
              {tr("Última vez:")} {detail.last_run_at ? new Date(detail.last_run_at).toLocaleString(intlLocale()) : "—"} · {tr("Resultado:")}{" "}
              {detail.last_result.outcome ?? tr("siguió conversando")}
            </p>
            <div className="space-y-2 rounded-2xl bg-(--surface-subtle) p-3">
              {(detail.last_result.transcript ?? [{ role: "asistente", text: detail.last_result.reply }]).map((t, i) => (
                <div key={i} className={cn("flex", t.role === "cliente" ? "justify-end" : "justify-start")}>
                  <p className={cn("max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm", t.role === "cliente" ? "bg-(--maya-neutral-black) text-white" : "bg-white text-(--ink)")}>{t.text}</p>
                </div>
              ))}
            </div>
            {!detail.last_result.ok && <Alert tone="danger">{detail.last_result.problems.join(" · ")}</Alert>}
          </div>
        )}
      </Drawer>

      <Drawer flush
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? tr("Editar prueba") : "Nueva prueba"}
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
            <Field label={tr("Nombre")} htmlFor="ex-title">
              <Input id="ex-title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder={tr("Ej. Pregunta precio sin dar datos")} />
            </Field>
            <Field label={tr("Conversación")} htmlFor="ex-tr" hint={tr("Un mensaje por renglón empezando con «Cliente:» o «Asistente:». Se prueba hasta el último mensaje del cliente.")}>
              <Textarea id="ex-tr" rows={8} value={draft.transcript} onChange={(e) => setDraft({ ...draft, transcript: e.target.value })} className="font-mono text-xs" />
            </Field>
            <div className="space-y-2">
              <p className="text-sm font-medium text-(--ink)">{tr("Lo que esperas")}</p>
              {EXPECT_LABELS.map((x) => (
                <div key={x.key} className="flex items-center justify-between gap-3">
                  <label htmlFor={`ex-${x.key}`} className="text-sm text-(--ink-muted)">
                    {tl(x.label)}
                  </label>
                  <Select id={`ex-${x.key}`} className="h-9 w-40 text-xs" value={draft[x.key]} onChange={(e) => setDraft({ ...draft, [x.key]: e.target.value as Tri })}>
                    <option value="">{tr("No importa")}</option>
                    <option value="si">{tr("Sí")}</option>
                    <option value="no">{tr("No")}</option>
                  </Select>
                </div>
              ))}
            </div>
            <Field label={tr("No debe decir")} htmlFor="ex-no" hint={tr("Palabras separadas por coma, ej. $, pesos, por metro")}>
              <Input id="ex-no" value={draft.noDecir} onChange={(e) => setDraft({ ...draft, noDecir: e.target.value })} />
            </Field>
            <Field label={tr("Debe decir")} htmlFor="ex-si" hint={tr("Opcional. Palabras que deben aparecer en la respuesta.")}>
              <Input id="ex-si" value={draft.decir} onChange={(e) => setDraft({ ...draft, decir: e.target.value })} />
            </Field>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-(--surface-subtle) px-4 py-3">
              <span className="text-sm text-(--ink)">{tr("Incluir en «Probar todas»")}</span>
              <Switch checked={draft.is_active} onChange={(v) => setDraft({ ...draft, is_active: v })} label={tr("Incluir en «Probar todas»")} />
            </div>
            {error && <Alert tone="danger">{error}</Alert>}
          </div>
        )}
      </Drawer>
    </div>
  );
}
