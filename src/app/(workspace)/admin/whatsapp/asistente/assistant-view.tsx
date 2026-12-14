"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, SegmentedControl, cn } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { CatalogsPanel } from "./catalogs-panel";
import { GapsPanel } from "./gaps-panel";
import { KnowledgePanel } from "./knowledge-panel";
import { MetricsPanel } from "./metrics-panel";
import { SettingsPanel } from "./settings-panel";
import { Simulator } from "./simulator";
import { TestsPanel } from "./tests-panel";
import type { AiSettingsRow, CatalogRow, ExampleRow, GapRow, KnowledgeRow, LiveMetrics, UsageSummary } from "./types";
import { useTr } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

type Section = "resultados" | "simulador" | "conocimiento" | "preguntas" | "catalogos" | "pruebas" | "configuracion";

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

export function AssistantView(props: {
  settings: AiSettingsRow;
  knowledge: KnowledgeRow[];
  examples: ExampleRow[];
  usage: UsageSummary;
  catalogs: CatalogRow[];
  gaps: GapRow[];
  metrics: LiveMetrics;
}) {
  const tr = useTr(WHATSAPP);
  const router = useRouter();
  const [section, setSection] = useState<Section>(props.settings.enabled ? "resultados" : "simulador");
  const [settings, setSettings] = useState(props.settings);
  const [knowledge, setKnowledge] = useState(props.knowledge);
  const [examples, setExamples] = useState(props.examples);
  const [catalogs, setCatalogs] = useState(props.catalogs);
  const [gaps, setGaps] = useState(props.gaps);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setCatalogs(props.catalogs), [props.catalogs]);
  useEffect(() => setGaps(props.gaps), [props.gaps]);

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
      if (table === "bot_catalogs") setCatalogs((rows) => patch(rows, op === "DELETE" ? { id, deleted: true } : (record as unknown as CatalogRow)));
      if (table === "bot_gaps" && record) {
        const g = record as unknown as GapRow;
        setGaps((rows) => (g.status === "nuevo" ? [g, ...rows.filter((r) => r.id !== g.id)] : rows.filter((r) => r.id !== g.id)));
      }
      // Cada respuesta en vivo cambia los resultados: se piden de nuevo una sola vez por ráfaga.
      if (table === "bot_ai_runs") {
        if (refreshTimer.current) clearTimeout(refreshTimer.current);
        refreshTimer.current = setTimeout(() => router.refresh(), 5000);
      }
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
        <Stat label={tr("Estado")} value={settings.enabled ? tr("Encendido") : tr("Apagado")} dot={settings.enabled ? "bg-ok" : "bg-(--border-card)"} hint={!settings.enabled ? tr("Responde el menú actual") : settings.test_only ? tr("Solo en el número de prueba") : tr("Contesta solo en WhatsApp")} />
        <Stat label={tr("Temas activos")} value={activeKb} hint={pendingKb ? tr("{pendingKb} pendientes de completar", { pendingKb: pendingKb }) : "Todo completo"} />
        <Stat label={tr("Pruebas bien")} value={ranTests ? `${okTests}/${ranTests}` : "—"} hint={ranTests ? tr("Última corrida de cada una") : tr("Aún no se corren")} />
        <Stat label={tr("Usos en 30 días")} value={props.usage.runs} hint={props.usage.errors ? tr("{errors} con error", { errors: props.usage.errors }) : `${Math.round((props.usage.input + props.usage.output) / 1000)}k tokens`} />
      </div>

      <SegmentedControl<Section>
        label={tr("Secciones del asistente")}
        variant="underline"
        value={section}
        onChange={setSection}
        options={[
          { value: "resultados", label: tr("Resultados") },
          { value: "simulador", label: tr("Simulador") },
          { value: "conocimiento", label: tr("Conocimiento · {n}", { n: knowledge.length }) },
          { value: "preguntas", label: tr("Sin respuesta · {n}", { n: new Set(gaps.map((g) => g.question.toLowerCase())).size }) },
          { value: "catalogos", label: tr("Catálogos · {catalogs}", { catalogs: catalogs.length }) },
          { value: "pruebas", label: tr("Pruebas · {n}", { n: examples.length }) },
          { value: "configuracion", label: tr("Configuración") },
        ]}
      />

      <div key={section} className="maya-page-enter">
        {section === "simulador" && <Simulator fields={settings.required_fields} supplierFields={settings.supplier_fields ?? []} onSavedExample={() => {
              setSection("pruebas");
              router.refresh();
            }} />}
        {section === "conocimiento" && <KnowledgePanel rows={knowledge} onChange={(r) => setKnowledge((rows) => patch(rows, r))} />}
        {section === "resultados" && <MetricsPanel m={props.metrics} budget={Number(settings.daily_budget_usd ?? 8)} />}
        {section === "preguntas" && (
          <GapsPanel
            rows={gaps}
            onKnowledge={(r) => setKnowledge((rows) => patch(rows, r))}
            onChange={(ids, status) => setGaps((rows) => (status === "nuevo" ? rows : rows.filter((r) => !ids.includes(r.id))))}
          />
        )}
        {section === "catalogos" && <CatalogsPanel rows={catalogs} onChange={(r) => setCatalogs((rows) => patch(rows, r))} />}
        {section === "pruebas" && <TestsPanel rows={examples} onChange={(r) => setExamples((rows) => patch(rows, r))} />}
        {section === "configuracion" && <SettingsPanel settings={settings} />}
      </div>
    </div>
  );
}
