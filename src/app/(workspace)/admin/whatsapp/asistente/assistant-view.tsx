"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, SegmentedControl, cn } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { KnowledgePanel } from "./knowledge-panel";
import { SettingsPanel } from "./settings-panel";
import { Simulator } from "./simulator";
import { TestsPanel } from "./tests-panel";
import type { AiSettingsRow, ExampleRow, KnowledgeRow, UsageSummary } from "./types";

type Section = "simulador" | "conocimiento" | "pruebas" | "configuracion";

function Stat({ label, value, hint, dot }: { label: string; value: React.ReactNode; hint: string; dot?: string }) {
  return (
    <Card className="p-4">
      <p className="flex items-center gap-2 text-xs text-(--ink-muted)">
        {dot && <span className={cn("size-2 rounded-full", dot)} aria-hidden />}
        {label}
      </p>
      <p className="mt-1 text-xl font-medium tabular-nums text-(--ink)">{value}</p>
      <p className="mt-0.5 truncate text-xs text-(--ink-muted)">{hint}</p>
    </Card>
  );
}

/** Reemplaza, agrega o quita una fila por id (para cambios propios y en tiempo real). */
function patch<T extends { id: string; position: number }>(rows: T[], row: T | { id: string; deleted: true }): T[] {
  if ("deleted" in row) return rows.filter((r) => r.id !== row.id);
  const i = rows.findIndex((r) => r.id === row.id);
  const next = i >= 0 ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row];
  return next.sort((a, b) => a.position - b.position);
}

export function AssistantView(props: { settings: AiSettingsRow; knowledge: KnowledgeRow[]; examples: ExampleRow[]; usage: UsageSummary }) {
  const router = useRouter();
  const [section, setSection] = useState<Section>("simulador");
  const [settings, setSettings] = useState(props.settings);
  const [knowledge, setKnowledge] = useState(props.knowledge);
  const [examples, setExamples] = useState(props.examples);

  // Tras una recarga de datos del servidor (reconexión), se toma la versión nueva.
  useEffect(() => setSettings(props.settings), [props.settings]);
  useEffect(() => setKnowledge(props.knowledge), [props.knowledge]);
  useEffect(() => setExamples(props.examples), [props.examples]);

  // Cambios hechos por otras personas (u otra pestaña) llegan fila por fila.
  useRealtime<Record<string, unknown>>(
    ["bot:ai"],
    ({ op, table, record, old }) => {
      const id = String((record ?? old)?.id ?? "");
      if (table === "bot_ai_settings" && record) setSettings(record as unknown as AiSettingsRow);
      if (table === "bot_knowledge") setKnowledge((rows) => patch(rows, op === "DELETE" ? { id, deleted: true } : (record as unknown as KnowledgeRow)));
      if (table === "bot_examples") setExamples((rows) => patch(rows, op === "DELETE" ? { id, deleted: true } : (record as unknown as ExampleRow)));
    },
    { onResync: () => router.refresh() },
  );

  const activeKb = knowledge.filter((k) => k.is_active).length;
  const pendingKb = knowledge.filter((k) => /PENDIENTE/i.test(k.content)).length;
  const okTests = examples.filter((e) => e.is_active && e.last_result?.ok).length;
  const ranTests = examples.filter((e) => e.is_active && e.last_result).length;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Estado" value={settings.enabled ? "Encendido" : "Apagado"} dot={settings.enabled ? "bg-ok" : "bg-(--border-card)"} hint={settings.enabled ? "Esperando número de Meta" : "Responde el menú actual"} />
        <Stat label="Temas activos" value={activeKb} hint={pendingKb ? `${pendingKb} pendientes de completar` : "Todo completo"} />
        <Stat label="Pruebas bien" value={ranTests ? `${okTests}/${ranTests}` : "—"} hint={ranTests ? "Última corrida de cada una" : "Aún no se corren"} />
        <Stat label="Usos en 30 días" value={props.usage.runs} hint={props.usage.errors ? `${props.usage.errors} con error` : `${Math.round((props.usage.input + props.usage.output) / 1000)}k tokens`} />
      </div>

      <SegmentedControl<Section>
        label="Secciones del asistente"
        variant="underline"
        value={section}
        onChange={setSection}
        options={[
          { value: "simulador", label: "Simulador" },
          { value: "conocimiento", label: `Conocimiento · ${knowledge.length}` },
          { value: "pruebas", label: `Pruebas · ${examples.length}` },
          { value: "configuracion", label: "Configuración" },
        ]}
      />

      <div key={section} className="maya-page-enter">
        {section === "simulador" && <Simulator fields={settings.required_fields} onSavedExample={() => {
              setSection("pruebas");
              router.refresh();
            }} />}
        {section === "conocimiento" && <KnowledgePanel rows={knowledge} onChange={(r) => setKnowledge((rows) => patch(rows, r))} />}
        {section === "pruebas" && <TestsPanel rows={examples} onChange={(r) => setExamples((rows) => patch(rows, r))} />}
        {section === "configuracion" && <SettingsPanel settings={settings} />}
      </div>
    </div>
  );
}
