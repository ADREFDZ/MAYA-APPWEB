"use client";

import { useEffect, useState, useTransition } from "react";
import { Button, Card, Checkbox, Field, Input, Switch, Textarea, useToast } from "@/components/ui";
import { saveAiSettings } from "./actions";
import type { AiSettingsRow, FieldDef } from "./types";

type Form = Omit<AiSettingsRow, "model" | "updated_at">;
const pick = (s: AiSettingsRow): Form => ({
  enabled: s.enabled,
  assistant_name: s.assistant_name,
  persona: s.persona,
  goal: s.goal,
  required_fields: s.required_fields,
  handoff_rules: s.handoff_rules,
  forbidden: s.forbidden,
  closing_instruction: s.closing_instruction,
  max_turns: s.max_turns,
});

const TEXTS: { key: keyof Pick<Form, "persona" | "goal" | "handoff_rules" | "forbidden" | "closing_instruction">; label: string; hint: string; rows: number }[] = [
  { key: "persona", label: "Personalidad y tono", hint: "Cómo habla: de usted, mensajes cortos, cálido. Qué dice si le preguntan si es una persona.", rows: 5 },
  { key: "goal", label: "Objetivo", hint: "Qué debe lograr en cada conversación.", rows: 4 },
  { key: "handoff_rules", label: "Cuándo pedirte ayuda", hint: "Casos en que debe avisarte para que tú contestes desde la app.", rows: 4 },
  { key: "forbidden", label: "Lo que nunca debe hacer", hint: "Precios, existencias, fechas, teléfonos de vendedores, temas ajenos a MAYA…", rows: 4 },
  { key: "closing_instruction", label: "Cómo despedirse al registrar", hint: "Lo que dice cuando ya tiene los datos (como el mensaje actual del bot).", rows: 3 },
];

export function SettingsPanel({ settings }: { settings: AiSettingsRow }) {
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
  const setField = (i: number, patch: Partial<FieldDef>) => set("required_fields", form.required_fields.map((f, j) => (j === i ? { ...f, ...patch } : f)));

  const save = () =>
    start(async () => {
      setError(null);
      const res = await saveAiSettings(form);
      if (!res.ok) return void setError(res.error);
      setDirty(false);
      toast.ok("Configuración guardada");
    });

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-0">
          <p className="text-sm font-medium text-(--ink)">Atender WhatsApp con el asistente</p>
          <p className="text-xs text-(--ink-muted)">
            Encendido, el asistente conversa en lugar del menú de opciones. Se conectará al número real cuando Meta apruebe la cuenta; mientras, pruébalo en el simulador.
          </p>
        </div>
        <Switch checked={form.enabled} onChange={(v) => set("enabled", v)} label={form.enabled ? "Encendido" : "Apagado"} />
      </Card>

      <Card className="space-y-5 p-6">
        <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
          <Field label="Nombre del asistente" htmlFor="ai-name" hint="Uso interno; no se presenta con este nombre salvo que la personalidad lo indique.">
            <Input id="ai-name" value={form.assistant_name} onChange={(e) => set("assistant_name", e.target.value)} />
          </Field>
          <Field label="Máximo de mensajes" htmlFor="ai-turns" hint="Después te pide ayuda.">
            <Input id="ai-turns" type="number" min={4} max={80} value={form.max_turns} onChange={(e) => set("max_turns", Number(e.target.value))} />
          </Field>
        </div>
        {TEXTS.map((t) => (
          <Field key={t.key} label={t.label} htmlFor={`ai-${t.key}`} hint={t.hint}>
            <Textarea id={`ai-${t.key}`} rows={t.rows} value={form[t.key]} onChange={(e) => set(t.key, e.target.value)} />
          </Field>
        ))}
      </Card>

      <Card className="space-y-3 p-6">
        <div>
          <p className="text-sm font-medium text-(--ink)">Datos que debe reunir</p>
          <p className="text-xs text-(--ink-muted)">Los obligatorios se piden antes de registrar. Llegan a Solicitudes junto con el resumen de la conversación.</p>
        </div>
        <div className="space-y-2">
          {form.required_fields.map((f, i) => (
            <div key={i} className="grid items-center gap-2 rounded-xl border border-(--border-card) p-3 sm:grid-cols-[130px_1fr_1.4fr_auto_auto]">
              <Input aria-label="Clave" value={f.key} onChange={(e) => setField(i, { key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} className="h-9 font-mono text-xs" />
              <Input aria-label="Nombre" value={f.label} onChange={(e) => setField(i, { label: e.target.value })} className="h-9 text-sm" />
              <Input aria-label="Indicación" placeholder="Indicación (opcional)" value={f.hint ?? ""} onChange={(e) => setField(i, { hint: e.target.value })} className="h-9 text-xs" />
              <Checkbox checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} label="Obligatorio" />
              <Button variant="ghost" size="sm" onClick={() => set("required_fields", form.required_fields.filter((_, j) => j !== i))} aria-label={`Quitar ${f.label}`}>
                Quitar
              </Button>
            </div>
          ))}
        </div>
        <Button variant="secondary" size="sm" onClick={() => set("required_fields", [...form.required_fields, { key: `dato_${form.required_fields.length + 1}`, label: "Nuevo dato", required: false }])} disabled={form.required_fields.length >= 12}>
          Agregar dato
        </Button>
      </Card>

      <div className="sticky bottom-4 z-10 flex items-center justify-end gap-3 rounded-full border border-(--border-card) bg-white/90 p-2 pl-5 shadow-lg backdrop-blur">
        <p className="mr-auto text-xs text-(--ink-muted)">{error ? <span className="text-danger">{error}</span> : dirty ? "Cambios sin guardar" : "Todo guardado"}</p>
        <Button variant="ghost" size="sm" onClick={() => { setForm(pick(settings)); setDirty(false); setError(null); }} disabled={!dirty || pending}>
          Descartar
        </Button>
        <Button size="sm" onClick={save} disabled={!dirty || pending}>
          {pending ? "Guardando…" : "Guardar"}
        </Button>
      </div>
    </div>
  );
}
