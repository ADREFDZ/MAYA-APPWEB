"use client";

import { useMemo, useState } from "react";
import { Combobox, FacetList, FilterChip, PillInput, SegmentedControl, Switch, cn, type FacetOption } from "@/components/ui";
import { Avatar } from "@/components/ui/display";
import { Popover } from "@/components/ui/menu";
import { Icon } from "@/components/layout/icons";
import type { FieldDef, StageDef } from "@/lib/crm/config";
import type { CrmOption, Seller } from "@/lib/crm/data";
import {
  EMPTY_FILTERS,
  EMPTY_VALUE,
  OPERATOR_LABEL,
  activeFilterCount,
  needsValue,
  operatorsFor,
  quickValues,
  type AdvancedRule,
  type BoardFilters,
  type Operator,
} from "@/lib/crm/filters";
import { ToolLabel } from "./board-toolbar";
import { useLocale, useTr, useTrLoose } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";
import { CRM_BOARD } from "@/lib/i18n/phrases/crm-board";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";

type AnyRow = Record<string, unknown> & { id: string };

export type FilterContext = {
  noun: string;
  rows: AnyRow[];
  shown: number;
  stages: StageDef[];
  options: CrmOption[];
  sellers: Seller[];
  names: Record<string, string>;
  /** Columnas filtrables (de fábrica y propias). */
  fields: FieldDef[];
  /** Mostrar la columna Vendedor (gerencia y dirección). */
  showOwner: boolean;
  alertCount: number;
};

const STAGE_FIELD: FieldDef = { key: "stage", label: "Grupo", type: "option" };

/** Etiqueta legible de un valor según su columna. */
function labelFor(ctx: FilterContext, field: FieldDef, value: string): string {
  if (value === EMPTY_VALUE) return field.key === "owner_id" ? "Sin asignar" : "Sin dato";
  if (field.key === "stage") {
    const s = ctx.stages.find((x) => x.code === value);
    return s ? `${s.number} · ${s.label}` : value;
  }
  if (field.type === "owner") return ctx.names[value] ?? ctx.sellers.find((s) => s.id === value)?.name ?? "Otro usuario";
  if (field.type === "option") return ctx.options.find((o) => o.list === field.list && o.code === value)?.label ?? value;
  if (field.type === "bool") return value === "true" ? "Sí" : "No";
  if (field.type === "rating") return Number(value) > 0 ? "★".repeat(Number(value)) : "Sin estrellas";
  return value;
}

/** Valores posibles de una columna para «Valor» (avanzados); null = se escribe. */
function choicesFor(ctx: FilterContext, field: FieldDef): { value: string; label: string }[] | null {
  if (field.key === "stage") return ctx.stages.map((s) => ({ value: s.code, label: `${s.number} · ${s.label}` }));
  if (field.type === "owner") return ctx.sellers.map((s) => ({ value: s.id, label: s.name }));
  if (field.type === "option") return ctx.options.filter((o) => o.list === field.list && o.is_active).map((o) => ({ value: o.code, label: o.label }));
  if (field.type === "dropdown") return (field.options ?? []).map((o) => ({ value: o, label: o }));
  if (field.type === "bool") return [{ value: "true", label: "Sí" }, { value: "false", label: "No" }];
  return null;
}

/** Columnas con valores repetidos (sirven como filtro rápido). */
const QUICK_TYPES = new Set(["option", "owner", "dropdown", "bool", "rating"]);

/**
 * Filtrar (estilo Monday, con piezas reutilizables de la librería MAYA):
 * rápidos en columnas con casillas y conteos reales, avanzados con condiciones, fichas de lo activo arriba.
 * Todo aplica solo a la vista de quien filtra.
 */
export function FilterPanel({ ctx, filters, onChange, onSaveView }: { ctx: FilterContext; filters: BoardFilters; onChange: (f: BoardFilters) => void; onSaveView: () => void }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const locale = useLocale();
  const [mode, setMode] = useState<"quick" | "advanced">(filters.rules.length ? "advanced" : "quick");
  const count = activeFilterCount(filters);
  const quickFields = useMemo(() => {
    const list = [STAGE_FIELD, ...ctx.fields.filter((f) => QUICK_TYPES.has(f.type) && (f.type !== "owner" || ctx.showOwner))];
    const loc = ctx.fields.find((f) => f.key === "location");
    if (loc) list.push(loc);
    return list;
  }, [ctx.fields, ctx.showOwner]);

  // Fichas de lo que está activo
  const chips: { key: string; label: string; value: string; remove: () => void }[] = [];
  for (const f of quickFields) {
    for (const v of filters.quick[f.key] ?? []) {
      chips.push({
        key: `${f.key}:${v}`,
        label: f.label,
        value: labelFor(ctx, f, v),
        remove: () => onChange({ ...filters, quick: { ...filters.quick, [f.key]: (filters.quick[f.key] ?? []).filter((x) => x !== v) } }),
      });
    }
  }
  const allFields = [STAGE_FIELD, ...ctx.fields];
  for (const r of filters.rules) {
    const f = allFields.find((x) => x.key === r.field) ?? (r.field === "name" ? { key: "name", label: "Nombre", type: "text" as const } : null);
    if (!f || (needsValue(r.op) && r.value === "")) continue;
    chips.push({
      key: r.id,
      label: f.label,
      value: `${OPERATOR_LABEL[r.op]}${needsValue(r.op) ? ` ${choicesFor(ctx, f)?.find((c) => c.value === r.value)?.label ?? r.value}` : ""}`,
      remove: () => onChange({ ...filters, rules: filters.rules.filter((x) => x.id !== r.id) }),
    });
  }
  if (filters.onlyAlerts) chips.push({ key: "alerts", label: "Seguimiento", value: tr("con alerta"), remove: () => onChange({ ...filters, onlyAlerts: false }) });

  return (
    <Popover
      label={tr("Filtrar")}
      className="w-[min(590px,calc(100vw-24px))] max-h-[min(80vh,720px)] p-0"
      trigger={() => (
        <ToolLabel icon="filter" active={count > 0} count={count}>
          {tr("Filtrar")}
        </ToolLabel>
      )}
    >
      {() => (
        <div className="flex max-h-[inherit] flex-col text-left">
          {/* Cabecera */}
          <header className="space-y-3 border-b border-(--border-card) px-5 pb-3.5 pt-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-(--ink)">{tr("Filtrar {noun}s", { noun: ctx.noun })}</p>
                <p className="text-xs text-(--ink-muted)">
                  {tr("Se muestran")} <span className="font-medium tabular-nums text-(--ink)">{ctx.shown}</span> {tr("de {n} · solo cambia tu vista", { n: ctx.rows.length })}
                </p>
              </div>
              <SegmentedControl
                className="ml-auto"
                size="sm"
                label={tr("Tipo de filtro")}
                value={mode}
                onChange={setMode}
                options={[
                  { value: "quick", label: tr("Rápidos") },
                  { value: "advanced", label: tr("Avanzados"), count: filters.rules.length || undefined },
                ]}
              />
            </div>
            {chips.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {chips.map((c) => (
                  <FilterChip key={c.key} label={c.label} value={c.value} onRemove={c.remove} />
                ))}
              </div>
            )}
          </header>

          {/* Cuerpo */}
          <div key={mode} className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-(--surface-canvas)" style={{ animation: "maya-fade-up 220ms ease-out" }}>
            {mode === "quick" ? <QuickFilters ctx={ctx} fields={quickFields} filters={filters} onChange={onChange} /> : <AdvancedFilters ctx={ctx} filters={filters} onChange={onChange} />}
          </div>

          {/* Pie */}
          <footer className="flex flex-wrap items-center gap-3 border-t border-(--border-card) px-5 py-3">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-(--ink)">
              <Switch size="sm" checked={filters.onlyAlerts} onChange={(v) => onChange({ ...filters, onlyAlerts: v })} label={tr("Solo con alertas")} />
              {tr("Solo con alertas")}
              <span className="rounded-full bg-(--surface-subtle) px-1.5 text-[10px] tabular-nums text-(--ink-muted)">{ctx.alertCount}</span>
            </label>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                disabled={count === 0}
                onClick={() => onChange(EMPTY_FILTERS)}
                className="h-8 rounded-full px-3 text-xs text-(--ink-muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--ink) disabled:pointer-events-none disabled:opacity-40"
              >
                {tr("Borrar todo")}
              </button>
              <button
                type="button"
                disabled={count === 0}
                onClick={onSaveView}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-(--maya-neutral-black) px-4 text-xs font-medium !text-white transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-30"
              >
                <Icon name="plus" className="size-3.5" />
                {tr("Guardar como vista")}
              </button>
            </div>
          </footer>
        </div>
      )}
    </Popover>
  );
}

function QuickFilters({ ctx, fields, filters, onChange }: { ctx: FilterContext; fields: FieldDef[]; filters: BoardFilters; onChange: (f: BoardFilters) => void }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const locale = useLocale();
  const facets = useMemo(
    () =>
      fields.map((field) => {
        const counts = new Map<string, number>();
        for (const row of ctx.rows) for (const v of quickValues(row, field.key)) counts.set(v, (counts.get(v) ?? 0) + 1);
        const order = field.key === "stage" ? ctx.stages.map((s) => s.code) : (choicesFor(ctx, field)?.map((c) => c.value) ?? []);
        const options: FacetOption[] = Array.from(counts.entries())
          .sort((a, b) => {
            if (a[0] === EMPTY_VALUE) return 1;
            if (b[0] === EMPTY_VALUE) return -1;
            const ia = order.indexOf(a[0]);
            const ib = order.indexOf(b[0]);
            if (ia >= 0 && ib >= 0) return ia - ib;
            return b[1] - a[1];
          })
          .slice(0, 60)
          .map(([value, n]) => ({
            value,
            label: labelFor(ctx, field, value),
            count: n,
            color: field.key === "stage" ? ctx.stages.find((s) => s.code === value)?.color : undefined,
            leading: field.type === "owner" && value !== EMPTY_VALUE ? <Avatar name={labelFor(ctx, field, value)} size={18} /> : undefined,
          }));
        return { field, options };
      }),
    [fields, ctx],
  );

  function toggle(key: string, value: string) {
    const current = filters.quick[key] ?? [];
    onChange({ ...filters, quick: { ...filters.quick, [key]: current.includes(value) ? current.filter((v) => v !== value) : [...current, value] } });
  }

  return (
    <div className="grid grid-cols-1 gap-3 p-4 min-[440px]:grid-cols-2">
      {facets.map(({ field, options }, i) => (
        <div key={field.key} className="maya-stagger" style={{ animationDelay: `${i * 30}ms` }}>
          <FacetList
            title={field.label}
            options={options}
            selected={filters.quick[field.key] ?? []}
            onToggle={(v) => toggle(field.key, v)}
            onClear={() => onChange({ ...filters, quick: { ...filters.quick, [field.key]: [] } })}
          />
        </div>
      ))}
    </div>
  );
}

function AdvancedFilters({ ctx, filters, onChange }: { ctx: FilterContext; filters: BoardFilters; onChange: (f: BoardFilters) => void }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const locale = useLocale();
  const fields: FieldDef[] = useMemo(() => [{ key: "name", label: "Nombre", type: "text" }, STAGE_FIELD, ...ctx.fields.filter((f) => f.key !== "name")], [ctx.fields]);
  const rules = filters.rules;
  const setRules = (next: AdvancedRule[]) => onChange({ ...filters, rules: next });
  const patch = (id: string, p: Partial<AdvancedRule>) => setRules(rules.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const add = () => setRules([...rules, { id: Math.random().toString(36).slice(2, 9), field: "", op: "contains", value: "" }]);

  return (
    <div className="space-y-2.5 p-4">
      {rules.length === 0 && (
        <div className="rounded-2xl border border-dashed border-(--border-card) bg-white px-5 py-6 text-center">
          <p className="text-sm font-medium text-(--ink)">{tr("Combina condiciones")}</p>
          <p className="mt-1 text-xs text-(--ink-muted)">{tr("Por ejemplo: «Origen es MAYA ADS» y «Próximo seguimiento antes de» una fecha. Todas deben cumplirse.")}</p>
        </div>
      )}
      {rules.map((rule, i) => {
        const field = fields.find((f) => f.key === rule.field);
        const ops: Operator[] = field ? (field.key === "stage" ? ["is", "is_not"] : operatorsFor(field.type)) : ["contains"];
        const choices = field ? choicesFor(ctx, field) : null;
        return (
          <div key={rule.id} className="flex flex-wrap items-center gap-2 rounded-2xl border border-(--border-card) bg-white p-2.5" style={{ animation: "maya-fade-up 200ms ease-out" }}>
            <span className={cn("w-14 shrink-0 rounded-full px-2 py-1 text-center text-[11px] font-medium", i === 0 ? "text-(--ink-muted)" : "bg-(--surface-subtle) text-(--ink)")}>{i === 0 ? tr("Dónde") : tr("y")}</span>
            <Combobox
              className="min-w-0 flex-1 basis-36"
              label={tr("Columna")}
              placeholder={tr("Columna…")}
              value={rule.field || null}
              options={fields.map((f) => ({ value: f.key, label: L(f.label) }))}
              onChange={(key) => {
                const f = fields.find((x) => x.key === key);
                patch(rule.id, { field: key ?? "", op: f ? (f.key === "stage" ? "is" : operatorsFor(f.type)[0]) : "contains", value: "" });
              }}
            />
            <Combobox
              className="w-full min-[440px]:w-36"
              label={tr("Condición")}
              value={rule.op}
              options={ops.map((op) => ({ value: op, label: tr(OPERATOR_LABEL[op] as keyof typeof CRM_BOARD) }))}
              onChange={(op) => op && patch(rule.id, { op: op as Operator })}
            />
            {needsValue(rule.op) && (
              <div className="order-last min-w-0 basis-full pl-16">
                {choices ? (
                  <Combobox label={tr("Valor")} placeholder={tr("Valor…")} value={rule.value || null} options={choices} onChange={(v) => patch(rule.id, { value: v ?? "" })} />
                ) : (
                  <PillInput
                    value={rule.value}
                    disabled={!field}
                    type={field?.type === "date" ? "date" : field && ["money", "number", "rating"].includes(field.type) ? "number" : "text"}
                    onChange={(e) => patch(rule.id, { value: e.target.value })}
                    placeholder={field ? tr("Escribe el valor…") : tr("Elige una columna")}
                    aria-label={tr("Valor")}
                  />
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => setRules(rules.filter((r) => r.id !== rule.id))}
              aria-label={tr("Quitar condición")}
              className="ml-auto flex size-9 shrink-0 items-center justify-center rounded-full text-(--ink-muted) transition-colors hover:bg-danger/10 hover:text-danger"
            >
              <svg className="size-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                <path d="M6 6l8 8M14 6l-8 8" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        );
      })}
      <button type="button" onClick={add} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-dashed border-(--border-card) bg-white px-4 text-xs font-medium text-(--ink) transition-colors hover:border-(--maya-neutral-black)/30">
        <Icon name="plus" className="size-3.5" /> Filtro nuevo
      </button>
    </div>
  );
}
