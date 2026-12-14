"use client";

import { useMemo, useState, useTransition } from "react";
import { AnimatedNumber, SegmentedControl, cn } from "@/components/ui";
import { MenuItem, MenuLabel, Popover } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { SPRING } from "@/lib/motion";
import { setItemDone, setModuleStatus } from "../actions";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";

export type ModuleRow = {
  code: string;
  phase: number;
  name: string;
  description: string | null;
  status: "pendiente" | "construccion" | "pruebas" | "listo";
  position: number;
  items: { id: string; label: string; done: boolean }[];
};
export type QualityRow = {
  code: string;
  label: string;
  description: string | null;
  area: string;
  target: string;
  is_enabled: boolean;
  last_value: number | null;
  last_total: number | null;
  last_run_at: string | null;
};
export type TemplateSummary = { code: string; name: string; spsReport: string; target: string; phase: number; fields: number; required: number; checks: number };

const PHASES: { n: number; name: string; goal: string }[] = [
  { n: 0, name: "Base del ERP", goal: "Lo que usan todos los módulos" },
  { n: 1, name: "Catálogo e inventario", goal: "Qué se vende y qué hay, placa por placa" },
  { n: 2, name: "Ventas", goal: "Del deal a la entrega sin recapturar" },
  { n: 3, name: "Compras e importación", goal: "Material con su costo real" },
  { n: 4, name: "Facturación, cobros y pagos", goal: "Dinero correcto y cartera real" },
  { n: 5, name: "Reportes y contabilidad", goal: "Decidir con números confiables" },
  { n: 6, name: "Pruebas y corte con SPS", goal: "Pasar de SPS sin perder ni inflar nada" },
];

const STATUS: Record<ModuleRow["status"], { label: string; cls: string; dot: string }> = {
  pendiente: { label: "Pendiente", cls: "bg-(--surface-subtle) text-(--ink-muted)", dot: "bg-(--maya-cool-gray-1)" },
  construccion: { label: "En construcción", cls: "bg-warning/15 text-warning", dot: "bg-warning" },
  pruebas: { label: "En pruebas", cls: "bg-info/15 text-info", dot: "bg-info" },
  listo: { label: "Listo", cls: "bg-ok/15 text-ok", dot: "bg-ok" },
};

/** Avance de un módulo: tareas hechas; si no tiene tareas, por su estado. */
function moduleProgress(m: ModuleRow) {
  if (m.items.length) return m.items.filter((i) => i.done).length / m.items.length;
  return m.status === "listo" ? 1 : m.status === "pruebas" ? 0.8 : m.status === "construccion" ? 0.4 : 0;
}

export function ProgressView({ modules: initial, checks, templates, canEdit }: { modules: ModuleRow[]; checks: QualityRow[]; templates: TemplateSummary[]; canEdit: boolean }) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_SALES);
  const [modules, setModules] = useState(initial);
  const [phase, setPhase] = useState<string>(() => String(PHASES.find((p) => initial.some((m) => m.phase === p.n && m.status !== "listo"))?.n ?? 0));
  const [section, setSection] = useState<"modulos" | "calidad" | "plantillas">("modulos");
  const [, start] = useTransition();
  const toast = useToast();

  const byPhase = useMemo(
    () =>
      PHASES.map((p) => {
        const list = modules.filter((m) => m.phase === p.n);
        const pct = list.length ? list.reduce((s, m) => s + moduleProgress(m), 0) / list.length : 0;
        return { ...p, list, pct, done: list.filter((m) => m.status === "listo").length };
      }),
    [modules],
  );
  const total = modules.length ? (modules.reduce((s, m) => s + moduleProgress(m), 0) / modules.length) * 100 : 0;
  const current = byPhase.find((p) => String(p.n) === phase) ?? byPhase[0];

  function changeStatus(m: ModuleRow, status: ModuleRow["status"]) {
    const before = m.status;
    setModules((prev) => prev.map((x) => (x.code === m.code ? { ...x, status } : x)));
    start(async () => {
      const res = await setModuleStatus(m.code, status);
      if (!res.ok) {
        setModules((prev) => prev.map((x) => (x.code === m.code ? { ...x, status: before } : x)));
        toast.error(res.error);
      }
    });
  }
  function toggleItem(m: ModuleRow, id: string, done: boolean) {
    setModules((prev) => prev.map((x) => (x.code === m.code ? { ...x, items: x.items.map((i) => (i.id === id ? { ...i, done } : i)) } : x)));
    start(async () => {
      const res = await setItemDone(id, done);
      if (!res.ok) {
        setModules((prev) => prev.map((x) => (x.code === m.code ? { ...x, items: x.items.map((i) => (i.id === id ? { ...i, done: !done } : i)) } : x)));
        toast.error(res.error);
      }
    });
  }

  return (
    <div className="space-y-6">
      {/* Resumen general */}
      <section className="maya-stagger grid gap-4 rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card) lg:grid-cols-[220px_1fr]">
        <div>
          <p className="text-xs font-medium text-(--ink-muted)">{tr("Avance total del ERP")}</p>
          <p className="mt-1 text-4xl font-medium tracking-tight text-(--ink)">
            <AnimatedNumber value={Math.round(total)} suffix="%" />
          </p>
          <p className="mt-1 text-xs text-(--ink-muted)">
            {modules.filter((m) => m.status === "listo").length} de {modules.length} módulos listos
          </p>
        </div>
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
          {byPhase.map((p, i) => (
            <li key={p.n}>
              <button
                type="button"
                onClick={() => (setPhase(String(p.n)), setSection("modulos"))}
                className={cn(
                  "w-full rounded-2xl border p-3 text-left transition-all duration-200 hover:-translate-y-0.5",
                  String(p.n) === phase ? "border-(--maya-neutral-black)/30 bg-(--surface-canvas)" : "border-(--border-card) bg-white hover:bg-(--surface-canvas)",
                )}
              >
                <p className="text-[10px] font-medium uppercase tracking-wider text-(--ink-muted)">Fase {p.n}</p>
                <p className="mt-0.5 line-clamp-2 min-h-8 text-xs font-medium leading-tight text-(--ink)">{tl(p.name)}</p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-(--surface-subtle)">
                  <div
                    className={cn("h-full origin-left rounded-full", p.pct >= 1 ? "bg-ok" : "bg-(--maya-neutral-black)")}
                    style={{ width: `${Math.max(p.pct * 100, p.pct > 0 ? 4 : 0)}%`, animation: `maya-grow-x 700ms cubic-bezier(0.2,0.8,0.2,1) ${i * 60}ms both`, transition: `width ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}` }}
                  />
                </div>
                <p className="mt-1 text-[10px] tabular-nums text-(--ink-muted)">{Math.round(p.pct * 100)}%</p>
              </button>
            </li>
          ))}
        </ol>
      </section>

      <SegmentedControl
        label={tr("Sección")}
        value={section}
        onChange={setSection}
        options={[
          { value: "modulos", label: tr("Fases y módulos") },
          { value: "calidad", label: tr("Calidad de datos"), count: checks.length },
          { value: "plantillas", label: tr("Plantillas de importación"), count: templates.length },
        ]}
      />

      <div key={section + phase} style={{ animation: "maya-fade-up 240ms ease-out" }}>
        {section === "modulos" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-lg font-medium text-(--ink)">
                  {tl("Fase")} {current.n} · {tl(current.name)}
                </h2>
                <p className="text-xs text-(--ink-muted)">{tl(current.goal)}</p>
              </div>
              <SegmentedControl label={tr("Fase")} size="sm" value={phase} onChange={setPhase} options={PHASES.map((p) => ({ value: String(p.n), label: `F${p.n}` }))} />
            </div>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {current.list.map((m, i) => (
                <ModuleCard key={m.code} m={m} index={i} canEdit={canEdit} onStatus={(s) => changeStatus(m, s)} onItem={(id, d) => toggleItem(m, id, d)} />
              ))}
            </div>
          </section>
        )}

        {section === "calidad" && (
          <section className="rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)">
            <header className="border-b border-(--border-card) px-5 py-4">
              <h2 className="text-base font-medium text-(--ink)">{tr("Calidad de los datos de SPS")}</h2>
              <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("Se calculan solos con cada importación de prueba (Fase 6). Hasta entonces no se importa ningún dato.")}</p>
            </header>
            <ul className="divide-y divide-(--border-card)">
              {checks.map((c, i) => (
                <li key={c.code} className="maya-row-in flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3" style={{ animationDelay: `${i * 20}ms` }}>
                  <span className={cn("size-2 shrink-0 rounded-full", c.is_enabled ? "bg-ok" : "bg-(--maya-cool-gray-1)")} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-(--ink)">{c.label}</p>
                    <p className="text-xs text-(--ink-muted)">{c.description}</p>
                  </div>
                  <span className="rounded-full bg-(--surface-subtle) px-2.5 py-1 text-[11px] text-(--ink-muted)">{c.area}</span>
                  <span className="w-20 text-right text-xs text-(--ink-muted)">Meta {c.target}</span>
                  <span className="w-40 text-right text-xs font-medium text-(--ink-muted)">{c.is_enabled && c.last_total ? tr("{last_value} de {last_total}", { last_value: c.last_value ?? 0, last_total: c.last_total }) : tr("Se enciende en la Fase 6")}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {section === "plantillas" && (
          <section className="space-y-3">
            <p className="text-xs text-(--ink-muted)">{tr("Cada plantilla sabe leer un Excel de SPS: qué columna va a dónde, qué es obligatorio y qué revisar. Están probadas con datos de ejemplo; los datos reales se cargan hasta la Fase 6.")}</p>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {templates.map((t, i) => (
                <article key={t.code} className="maya-stagger rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card)" style={{ animationDelay: `${i * 40}ms` }}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-(--ink)">{t.name}</p>
                      <p className="text-xs text-(--ink-muted)">SPS: «{t.spsReport}»</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-ok/15 px-2.5 py-1 text-[11px] font-medium text-ok">{tr("Lista · sin importar")}</span>
                  </div>
                  <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                    {[
                      ["Columnas", t.fields],
                      ["Obligatorias", t.required],
                      ["Revisiones", t.checks],
                    ].map(([l, v]) => (
                      <div key={l as string} className="rounded-xl bg-(--surface-canvas) px-2 py-2">
                        <dt className="text-[10px] text-(--ink-muted)">{l}</dt>
                        <dd className="text-base font-medium tabular-nums text-(--ink)">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-3 text-xs text-(--ink-muted)">Destino: {t.target}</p>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function ModuleCard({ m, index, canEdit, onStatus, onItem }: { m: ModuleRow; index: number; canEdit: boolean; onStatus: (s: ModuleRow["status"]) => void; onItem: (id: string, done: boolean) => void }) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_SALES);
  const st = STATUS[m.status];
  const done = m.items.filter((i) => i.done).length;
  const pct = moduleProgress(m);
  const pill = (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium", st.cls)}>
      <span className={cn("size-1.5 rounded-full", st.dot)} />
      {tl(st.label)}
    </span>
  );
  return (
    <article className="maya-stagger flex flex-col rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card)" style={{ animationDelay: `${index * 40}ms` }}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-(--ink)">{m.name}</p>
          {m.description && <p className="mt-0.5 text-xs text-(--ink-muted)">{m.description}</p>}
        </div>
        {canEdit ? (
          <Popover label={tr("Estado de {name}", { name: m.name })} align="right" trigger={() => pill}>
            {() => (
              <>
                <MenuLabel>{tr("Estado")}</MenuLabel>
                {(Object.keys(STATUS) as ModuleRow["status"][]).map((s) => (
                  <MenuItem key={s} onClick={() => onStatus(s)} icon={<span className={cn("size-2 rounded-full", STATUS[s].dot)} />} hint={m.status === s ? "✓" : undefined}>
                    {tl(STATUS[s].label)}
                  </MenuItem>
                ))}
              </>
            )}
          </Popover>
        ) : (
          pill
        )}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-(--surface-subtle)">
          <div className={cn("h-full rounded-full", pct >= 1 ? "bg-ok" : "bg-(--maya-neutral-black)")} style={{ width: `${pct * 100}%`, transition: `width ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}` }} />
        </div>
        <span className="text-[11px] tabular-nums text-(--ink-muted)">
          {done}/{m.items.length}
        </span>
      </div>
      {m.items.length > 0 && (
        <ul className="mt-3 space-y-1">
          {m.items.map((it) => (
            <li key={it.id}>
              <label className={cn("flex items-center gap-2.5 rounded-lg px-1.5 py-1 text-xs transition-colors", canEdit ? "cursor-pointer hover:bg-(--surface-canvas)" : "")}>
                <input
                  type="checkbox"
                  checked={it.done}
                  disabled={!canEdit}
                  onChange={(e) => onItem(it.id, e.target.checked)}
                  className="size-3.5 accent-(--maya-neutral-black)"
                />
                <span className={cn("transition-colors", it.done ? "text-(--ink-muted) line-through" : "text-(--ink)")}>{it.label}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
