"use client";

import { useMemo, useState, useTransition } from "react";
import { AnimatedNumber, Badge, Drawer, SegmentedControl, cn } from "@/components/ui";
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
export type TemplateSummary = {
  code: string;
  name: string;
  spsReport: string;
  target: string;
  phase: number;
  /** «excel» = encabezados de una exportación real; «pantalla» = de las columnas de SPS, por confirmar con el Excel. */
  headersFrom: "excel" | "pantalla";
  spsPath: string | null;
  purpose: string | null;
  /** Columnas que identifican un registro. */
  key: string[];
  fields: { source: string; label: string; type: string; required: boolean; note: string | null }[];
  checks: { label: string; severity: "error" | "aviso" }[];
};

const FIELD_TYPE: Record<string, string> = {
  text: "Texto",
  number: "Número",
  money: "Importe",
  date: "Fecha",
  bool: "Sí / No",
  currency: "Moneda",
  enum: "De una lista",
  dimensions: "Medidas",
  thickness: "Espesor",
  po_status: "Estatus de OC",
};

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
  const [tplPhase, setTplPhase] = useState("todas");
  const [openTpl, setOpenTpl] = useState<TemplateSummary | null>(null);
  const shownTemplates = tplPhase === "todas" ? templates : templates.filter((t) => String(t.phase) === tplPhase);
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
                <p className="text-xs font-medium uppercase tracking-wider text-(--ink-muted)">Fase {p.n}</p>
                <p className="mt-0.5 line-clamp-2 min-h-8 text-xs font-medium leading-tight text-(--ink)">{tl(p.name)}</p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-(--surface-subtle)">
                  <div
                    className={cn("h-full origin-left rounded-full", p.pct >= 1 ? "bg-ok" : "bg-(--maya-neutral-black)")}
                    style={{ width: `${Math.max(p.pct * 100, p.pct > 0 ? 4 : 0)}%`, animation: `maya-grow-x 700ms cubic-bezier(0.2,0.8,0.2,1) ${i * 60}ms both`, transition: `width ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}` }}
                  />
                </div>
                <p className="mt-1 text-xs tabular-nums text-(--ink-muted)">{Math.round(p.pct * 100)}%</p>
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
                  <span className="rounded-full bg-(--surface-subtle) px-2.5 py-1 text-xs text-(--ink-muted)">{c.area}</span>
                  <span className="w-20 text-right text-xs text-(--ink-muted)">Meta {c.target}</span>
                  <span className="w-40 text-right text-xs font-medium text-(--ink-muted)">{c.is_enabled && c.last_total ? tr("{last_value} de {last_total}", { last_value: c.last_value ?? 0, last_total: c.last_total }) : tr("Se enciende en la Fase 6")}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {section === "plantillas" && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <p className="max-w-2xl text-xs text-(--ink-muted)">{tr("Cada plantilla sabe leer un Excel de SPS: qué columna va a dónde, qué es obligatorio y qué revisar. Están probadas con datos de ejemplo; los datos reales se cargan hasta la Fase 6.")}</p>
              <SegmentedControl
                label={tr("Fase")}
                size="sm"
                value={tplPhase}
                onChange={setTplPhase}
                options={[
                  { value: "todas", label: tr("Todas"), count: templates.length },
                  ...[...new Set(templates.map((t) => t.phase))].sort().map((n) => ({ value: String(n), label: `F${n}`, count: templates.filter((t) => t.phase === n).length })),
                ]}
              />
            </div>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {shownTemplates.map((t, i) => (
                <button
                  key={t.code}
                  type="button"
                  onClick={() => setOpenTpl(t)}
                  className="maya-stagger group flex flex-col rounded-(--radius-card) border border-(--border-card) bg-white p-5 text-left shadow-(--shadow-card) transition hover:border-(--ink)/20 focus-visible:outline-2 focus-visible:outline-(--ink)"
                  style={{ animationDelay: `${i * 40}ms` }}
                >
                  <div className="flex w-full items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-(--ink)">{tl(t.name)}</p>
                      <p className="truncate text-xs text-(--ink-muted)">SPS: «{t.spsReport}»</p>
                    </div>
                    {t.headersFrom === "excel"
                      ? <Badge tone="ok">{tr("Lista · sin importar")}</Badge>
                      : <Badge tone="warning">{tr("Confirmar con el Excel")}</Badge>}
                  </div>
                  <dl className="mt-4 grid w-full grid-cols-3 gap-2 text-center">
                    {[
                      [tr("Columnas"), t.fields.length],
                      [tr("Obligatorias"), t.fields.filter((f) => f.required).length],
                      [tr("Revisiones"), t.checks.length],
                    ].map(([l, v]) => (
                      <div key={l as string} className="rounded-xl bg-(--surface-canvas) px-2 py-2">
                        <dt className="text-xs text-(--ink-muted)">{l}</dt>
                        <dd className="text-base font-medium tabular-nums text-(--ink)">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-3 flex w-full items-center justify-between gap-2 text-xs">
                    <span className="truncate text-(--ink-muted)">{tr("Destino:")} {tl(t.target)}</span>
                    <span className="shrink-0 font-medium text-(--ink) group-hover:underline">{tr("Ver mapeo")}</span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}
        <TemplateDrawer template={openTpl} onClose={() => setOpenTpl(null)} />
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
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium", st.cls)}>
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
        <span className="text-xs tabular-nums text-(--ink-muted)">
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

/**
 * Mapeo de una plantilla (ADR-129): qué columna del Excel de SPS va a qué dato del ERP, de qué tipo, si es
 * obligatoria y qué se revisa antes de importar. Solo lectura: sirve para que Compras, Finanzas o Marco lo validen.
 */
function TemplateDrawer({ template: t, onClose }: { template: TemplateSummary | null; onClose: () => void }) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_SALES);
  return (
    <Drawer open={!!t} onClose={onClose} width="max-w-3xl" title={t ? tl(t.name) : ""} label={tr("Mapeo de la plantilla")}>
      {t && (
        <div className="space-y-5">
          <div className="space-y-2 text-sm">
            {t.purpose && <p className="text-(--ink)">{tl(t.purpose)}</p>}
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              <div><dt className="text-xs text-(--ink-muted)">{tr("Reporte de SPS")}</dt><dd className="text-(--ink)">{t.spsReport}</dd></div>
              <div><dt className="text-xs text-(--ink-muted)">{tr("Dónde está")}</dt><dd className="text-(--ink)">{t.spsPath ?? "—"}</dd></div>
              <div><dt className="text-xs text-(--ink-muted)">{tr("Llega a")}</dt><dd className="text-(--ink)">{tl(t.target)}</dd></div>
              <div><dt className="text-xs text-(--ink-muted)">{tr("No se repite")}</dt><dd className="text-(--ink)">{t.key.join(" + ")}</dd></div>
            </dl>
            {t.headersFrom === "pantalla" && (
              <p className="rounded-xl bg-warning/10 px-3 py-2 text-xs text-(--ink)">{tr("Encabezados tomados de las pantallas de SPS. En la Fase 6, al exportar el Excel, se confirma que se llamen igual; si cambia alguno, se corrige aquí antes de importar.")}</p>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-(--border-card)">
            <table className="w-full text-table">
              <thead className="bg-(--surface-subtle) text-xs text-(--ink-muted)">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">{tr("Columna en SPS")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Dato en MAYA")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Tipo")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--border-card)">
                {t.fields.map((f) => (
                  <tr key={f.source} className="align-top">
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-(--ink)">{f.source}</td>
                    <td className="px-3 py-2">
                      <span className="text-(--ink)">{tl(f.label)}</span>
                      {f.required && <span className="ml-2 text-xs font-medium text-danger">{tr("obligatoria")}</span>}
                      {f.note && <span className="mt-0.5 block text-xs text-(--ink-muted)">{tl(f.note)}</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs text-(--ink-muted)">{tl(FIELD_TYPE[f.type] ?? f.type)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h3 className="mb-2 text-sm font-medium text-(--ink)">{tr("Qué se revisa antes de importar")}</h3>
            <ul className="space-y-1.5 text-sm">
              <li className="flex items-center gap-2"><Badge tone="danger">{tr("Error")}</Badge><span>{tr("Falta una columna obligatoria, el dato no se entiende o el registro se repite")}</span></li>
              {t.checks.map((c) => (
                <li key={c.label} className="flex items-center gap-2">
                  <Badge tone={c.severity === "error" ? "danger" : "warning"}>{c.severity === "error" ? tr("Error") : tr("Aviso")}</Badge>
                  <span>{tl(c.label)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-(--ink-muted)">{tr("Un error detiene ese renglón; un aviso deja importarlo y queda en el reporte de calidad.")}</p>
          </div>
        </div>
      )}
    </Drawer>
  );
}
