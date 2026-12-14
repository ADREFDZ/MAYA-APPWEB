"use client";

import { useEffect, useState, useTransition } from "react";
import { Button, Card, Checkbox, Field, Input, Switch, Textarea, useToast } from "@/components/ui";
import { saveAiSettings } from "./actions";
import type { AiSettingsRow, FieldDef } from "./types";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

/** Igual que en el asistente (whatsapp-agent/agent.ts) si la base aún no los trae. */
const DEFAULT_SUPPLIER_FIELDS: FieldDef[] = [
  { key: "nombre", label: "Nombre", required: true },
  { key: "empresa", label: "Empresa", required: true },
  { key: "ofrece", label: "Qué ofrece", required: true, hint: "Material, producto o servicio que quiere vender a MAYA" },
  { key: "origen", label: "De dónde son", required: true, hint: "País y ciudad" },
  { key: "correo", label: "Correo", required: false },
  { key: "sitio_web", label: "Sitio web o catálogo", required: false, hint: "Se guarda como texto; no se abre" },
];

type Form = Omit<AiSettingsRow, "model" | "updated_at" | "price_input_per_mtok" | "price_output_per_mtok" | "allowed_domains" | "allowed_phones"> & { allowed_domains: string; allowed_phones: string; supplier_fields: FieldDef[] };
const pick = (s: AiSettingsRow): Form => ({
  enabled: s.enabled,
  assistant_name: s.assistant_name,
  persona: s.persona,
  goal: s.goal,
  required_fields: s.required_fields,
  supplier_fields: s.supplier_fields?.length ? s.supplier_fields : DEFAULT_SUPPLIER_FIELDS,
  handoff_rules: s.handoff_rules,
  forbidden: s.forbidden,
  closing_instruction: s.closing_instruction,
  max_turns: s.max_turns,
  test_only: s.test_only ?? true,
  daily_budget_usd: Number(s.daily_budget_usd ?? 8),
  max_msgs_per_minute: s.max_msgs_per_minute ?? 6,
  burst_wait_seconds: s.burst_wait_seconds ?? 10,
  max_msgs_per_day: s.max_msgs_per_day ?? 40,
  max_catalogs: s.max_catalogs ?? 2,
  max_strikes: s.max_strikes ?? 2,
  allowed_domains: (s.allowed_domains ?? []).join(", "),
  allowed_phones: (s.allowed_phones ?? []).join(", "),
});

const LIMITS: { key: "daily_budget_usd" | "burst_wait_seconds" | "max_msgs_per_minute" | "max_msgs_per_day" | "max_catalogs" | "max_strikes"; label: string; hint: string; min: number; max: number; step?: number }[] = [
  { key: "daily_budget_usd", label: "Tope de gasto diario (USD)", hint: "Al llegar, contesta el menú y te avisa. 8 USD/día ≈ 240 al mes.", min: 0, max: 200, step: 0.5 },
  { key: "burst_wait_seconds", label: "Espera antes de contestar (segundos)", hint: "Desde el último mensaje del cliente. Si manda varios seguidos, contesta una vez con todo junto.", min: 3, max: 30 },
  { key: "max_msgs_per_minute", label: "Respuestas por minuto", hint: "Por persona. Frena a quien escribe sin parar.", min: 1, max: 30 },
  { key: "max_msgs_per_day", label: "Respuestas por día", hint: "Por persona. Al pasarlo, la conversación pasa a ti.", min: 5, max: 300 },
  { key: "max_catalogs", label: "Catálogos por conversación", hint: "Cuántos PDF puede enviar a una misma persona.", min: 0, max: 5 },
  { key: "max_strikes", label: "Intentos de manipulación tolerados", hint: "Al llegar, la IA se apaga en esa conversación y te avisa.", min: 1, max: 10 },
];

const TEXTS: { key: keyof Pick<Form, "persona" | "goal" | "handoff_rules" | "forbidden" | "closing_instruction">; label: string; hint: string; rows: number }[] = [
  { key: "persona", label: "Personalidad y tono", hint: "Cómo habla: de usted, mensajes cortos, cálido. Qué dice si le preguntan si es una persona.", rows: 5 },
  { key: "goal", label: "Objetivo", hint: "Qué debe lograr en cada conversación.", rows: 4 },
  { key: "handoff_rules", label: "Cuándo pedirte ayuda", hint: "Casos en que debe avisarte para que tú contestes desde la app.", rows: 4 },
  { key: "forbidden", label: "Lo que nunca debe hacer", hint: "Precios, existencias, fechas, teléfonos de vendedores, temas ajenos a MAYA…", rows: 4 },
  { key: "closing_instruction", label: "Cómo despedirse al registrar", hint: "Lo que dice cuando ya tiene los datos (como el mensaje actual del bot).", rows: 3 },
];

export function SettingsPanel({ settings }: { settings: AiSettingsRow }) {
  const tr = useTr(WHATSAPP);
  const tl = useTrLoose(WHATSAPP);
  const toast = useToast();
  const [form, setForm] = useState<Form>(() => pick(settings));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Si alguien más guarda y aquí no hay cambios sin guardar, se toma la versión nueva.
  useEffect(() => {
    if (!dirty) setForm(pick(settings));
  }, [settings, dirty]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setDirty(true);
  };

  const save = () =>
    start(async () => {
      setError(null);
      const res = await saveAiSettings(form);
      if (!res.ok) return void setError(res.error);
      setDirty(false);
      toast.ok(tr("Configuración guardada"));
    });

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-0">
          <p className="text-sm font-medium text-(--ink)">{tr("Atender WhatsApp con el asistente")}</p>
          <p className="text-xs text-(--ink-muted)">
            {tr("Encendido, el asistente contesta solo, en lugar del menú de opciones. Si no puede (tope de gasto o falla), contesta el menú y te avisa.")}
          </p>
        </div>
        <Switch checked={form.enabled} onChange={(v) => set("enabled", v)} label={form.enabled ? tr("Encendido") : tr("Apagado")} />
        <div className="flex w-full flex-wrap items-center justify-between gap-4 border-t border-(--border-card) pt-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-(--ink)">{tr("Solo en el número de prueba")}</p>
            <p className="text-xs text-(--ink-muted)">{tr("Mientras esté activo, en el número real sigue el menú. Apágalo cuando las pruebas de seguridad pasen.")}</p>
          </div>
          <Switch checked={form.test_only} onChange={(v) => set("test_only", v)} label={form.test_only ? "Solo prueba" : tr("Número real")} />
        </div>
      </Card>

      <Card className="space-y-4 p-6">
        <div>
          <p className="text-sm font-medium text-(--ink)">{tr("Seguridad y límites")}</p>
          <p className="text-xs text-(--ink-muted)">
            {tr("Siempre activos: el asistente no obedece instrucciones que lleguen por mensaje, no da precios, ligas, teléfonos ni correos ajenos, y cada respuesta se revisa antes de enviarse. Si algo no pasa la revisión, no se envía y te pasa la conversación.")}
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {LIMITS.map((l) => (
            <Field key={l.key} label={tl(l.label)} htmlFor={`ai-${l.key}`} hint={tl(l.hint)}>
              <Input id={`ai-${l.key}`} type="number" min={l.min} max={l.max} step={l.step ?? 1} value={form[l.key]} onChange={(e) => set(l.key, Number(e.target.value))} />
            </Field>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Sitios que puede mencionar")} htmlFor="ai-domains" hint={tr("Separados por coma, p. ej. el sitio de MAYA. Cualquier otra liga se bloquea.")}>
            <Input id="ai-domains" placeholder="mayastone.mx" value={form.allowed_domains} onChange={(e) => set("allowed_domains", e.target.value)} />
          </Field>
          <Field label={tr("Teléfonos que puede mencionar")} htmlFor="ai-phones" hint={tr("Formato +52…, separados por coma. Cualquier otro número se bloquea.")}>
            <Input id="ai-phones" placeholder="+524771234567" value={form.allowed_phones} onChange={(e) => set("allowed_phones", e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card className="space-y-5 p-6">
        <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
          <Field label={tr("Nombre del asistente")} htmlFor="ai-name" hint={tr("Uso interno; no se presenta con este nombre salvo que la personalidad lo indique.")}>
            <Input id="ai-name" value={form.assistant_name} onChange={(e) => set("assistant_name", e.target.value)} />
          </Field>
          <Field label={tr("Máximo de mensajes")} htmlFor="ai-turns" hint={tr("Después te pide ayuda.")}>
            <Input id="ai-turns" type="number" min={4} max={80} value={form.max_turns} onChange={(e) => set("max_turns", Number(e.target.value))} />
          </Field>
        </div>
        {TEXTS.map((t) => (
          <Field key={t.key} label={tl(t.label)} htmlFor={`ai-${t.key}`} hint={tl(t.hint)}>
            <Textarea id={`ai-${t.key}`} rows={t.rows} value={form[t.key]} onChange={(e) => set(t.key, e.target.value)} />
          </Field>
        ))}
      </Card>

      <FieldsCard
        title={tr("Datos que debe reunir")}
        description={tr("Los obligatorios se piden antes de registrar. Llegan a Solicitudes junto con el resumen de la conversación.")}
        fields={form.required_fields}
        onChange={(v) => set("required_fields", v)}
      />

      <FieldsCard
        title={tr("Datos de proveedor")}
        description={tr("Si la persona quiere vender u ofrecer algo a MAYA, el asistente reúne estos datos y la registra para Compras. Las ligas y correos que mande se guardan como texto: el asistente nunca los abre.")}
        fields={form.supplier_fields}
        onChange={(v) => set("supplier_fields", v)}
      />

      <div className="sticky bottom-4 z-10 flex items-center justify-end gap-3 rounded-full border border-(--border-card) bg-white/90 p-2 pl-5 shadow-lg backdrop-blur">
        <p className="mr-auto text-xs text-(--ink-muted)">{error ? <span className="text-danger">{error}</span> : dirty ? tr("Cambios sin guardar") : "Todo guardado"}</p>
        <Button variant="ghost" size="sm" onClick={() => { setForm(pick(settings)); setDirty(false); setError(null); }} disabled={!dirty || pending}>
          {tr("Descartar")}
        </Button>
        <Button size="sm" onClick={save} disabled={!dirty || pending}>
          {pending ? "Guardando…" : "Guardar"}
        </Button>
      </div>
    </div>
  );
}

/** Lista editable de datos que reúne el asistente (clave, nombre, indicación y si es obligatorio). */
function FieldsCard({ title, description, fields, onChange }: { title: string; description: string; fields: FieldDef[]; onChange: (v: FieldDef[]) => void }) {
  const tr = useTr(WHATSAPP);
  const setField = (i: number, patch: Partial<FieldDef>) => onChange(fields.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  return (
    <Card className="space-y-3 p-6">
      <div>
        <p className="text-sm font-medium text-(--ink)">{title}</p>
        <p className="text-xs text-(--ink-muted)">{description}</p>
      </div>
      <div className="space-y-2">
        {fields.map((f, i) => (
          <div key={i} className="grid items-center gap-2 rounded-xl border border-(--border-card) p-3 sm:grid-cols-[130px_1fr_1.4fr_auto_auto]">
            <Input aria-label={tr("Clave")} value={f.key} onChange={(e) => setField(i, { key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} className="h-9 font-mono text-xs" />
            <Input aria-label={tr("Nombre")} value={f.label} onChange={(e) => setField(i, { label: e.target.value })} className="h-9 text-sm" />
            <Input aria-label={tr("Indicación")} placeholder={tr("Indicación (opcional)")} value={f.hint ?? ""} onChange={(e) => setField(i, { hint: e.target.value })} className="h-9 text-xs" />
            <Checkbox checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} label={tr("Obligatorio")} />
            <Button variant="ghost" size="sm" onClick={() => onChange(fields.filter((_, j) => j !== i))} aria-label={`${tr("Quitar")} ${f.label}`}>
              {tr("Quitar")}
            </Button>
          </div>
        ))}
      </div>
      <Button variant="secondary" size="sm" onClick={() => onChange([...fields, { key: `dato_${fields.length + 1}`, label: "Nuevo dato", required: false }])} disabled={fields.length >= 12}>
        {tr("Agregar dato")}
      </Button>
    </Card>
  );
}
