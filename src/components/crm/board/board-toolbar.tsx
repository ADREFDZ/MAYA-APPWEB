"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/components/ui";
import { Avatar } from "@/components/ui/display";
import { Switch } from "@/components/ui/controls";
import { MenuItem, MenuLabel, MenuSeparator, Popover } from "@/components/ui/menu";
import { Icon, type AnyIcon } from "@/components/layout/icons";
import { SPRING } from "@/lib/motion";
import type { StageDef } from "@/lib/crm/config";
import type { CrmOption, Seller } from "@/lib/crm/data";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { CRM_BOARD } from "@/lib/i18n/phrases/crm-board";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";

/** Botón plano de la barra del tablero (Buscar, Persona, Filtrar…). */
export function ToolLabel({ icon, children, active, count }: { icon: AnyIcon; children: React.ReactNode; active?: boolean; count?: number }) {
  return (
    <span
      className={cn(
        "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[13px] transition-colors",
        active ? "bg-(--surface-subtle) text-(--ink)" : "text-(--ink) hover:bg-(--surface-canvas)",
      )}
    >
      <Icon name={icon} className="size-4 text-(--ink-muted)" />
      {children}
      {count ? (
        <span key={count} className="rounded-full bg-(--maya-neutral-black) px-1.5 text-[10px] font-medium tabular-nums !text-white" style={{ animation: `maya-pop ${SPRING.bouncy.ms}ms ${SPRING.bouncy.ease}` }}>
          {count}
        </span>
      ) : null}
    </span>
  );
}

/** «Agregar lead» con flecha para elegir el grupo (como Monday). */
export function AddSplitButton({ noun, stages, onAdd }: { noun: string; stages: StageDef[]; onAdd: (stage: string) => void }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  if (stages.length === 0) return null;
  return (
    <span className="inline-flex h-8 overflow-hidden rounded-lg bg-(--maya-neutral-black) !text-white shadow-sm">
      <button type="button" onClick={() => onAdd(stages[0].code)} className="flex items-center gap-1.5 px-3 text-[13px] font-medium transition-colors hover:bg-white/10">
        <Icon name="plus" className="size-3.5" />
        {tr("Agregar {noun}", { noun })}
      </button>
      <span className="w-px bg-white/20" aria-hidden />
      <Popover
        label={tr("Agregar {noun} en otro grupo", { noun })}
        trigger={(open) => (
          <span className="flex h-8 w-8 items-center justify-center transition-colors hover:bg-white/10">
            <Icon name="chevron" className={cn("size-3.5 transition-transform", open && "rotate-180")} />
          </span>
        )}
      >
        {() => (
          <>
            <MenuLabel>{tr("Agregar en…")}</MenuLabel>
            {stages.map((s) => (
              <MenuItem key={s.code} onClick={() => onAdd(s.code)} icon={<span className="size-2.5 rounded-full" style={{ background: s.color }} />}>
                {s.number} · {L(s.label)}
              </MenuItem>
            ))}
          </>
        )}
      </Popover>
    </span>
  );
}

/** «Buscar» que se abre en un campo al hacer clic y se cierra si queda vacío. */
export function SearchToggle({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const tr = useTr(CRM_BOARD);
  const [open, setOpen] = useState(Boolean(value));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  const expanded = open || Boolean(value);
  return (
    <span
      className={cn("relative inline-flex h-8 items-center overflow-hidden rounded-lg transition-colors", expanded ? "bg-white ring-1 ring-(--border-card)" : "hover:bg-(--surface-canvas)")}
      style={{ width: expanded ? 240 : 82, transition: `width ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}` }}
    >
      <button type="button" onClick={() => setOpen(true)} aria-label={tr("Buscar")} tabIndex={expanded ? -1 : 0} className="flex h-8 shrink-0 items-center gap-1.5 pl-2.5 text-[13px] text-(--ink)">
        <Icon name="search" className="size-4 text-(--ink-muted)" />
        {!expanded && tr("Buscar")}
      </button>
      <input
        ref={input}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => !value && setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onChange("");
            setOpen(false);
          }
        }}
        placeholder={placeholder}
        aria-label={tr("Buscar en el tablero")}
        tabIndex={expanded ? 0 : -1}
        className={cn("h-8 min-w-0 flex-1 bg-transparent pl-2 pr-7 text-[13px] text-(--ink) outline-none placeholder:text-(--ink-muted)", !expanded && "pointer-events-none")}
      />
      {value && (
        <button type="button" onClick={() => onChange("")} aria-label={tr("Limpiar búsqueda")} className="absolute right-1.5 flex size-5 items-center justify-center rounded-full bg-(--surface-subtle) text-[10px] text-(--ink-muted) hover:text-(--ink)">
          ✕
        </button>
      )}
    </span>
  );
}

/** «Persona»: filtra por vendedor con sus avatares. */
export function PersonFilter({ sellers, value, onChange }: { sellers: Seller[]; value: string; onChange: (v: string) => void }) {
  const tr = useTr(CRM_BOARD);
  const chosen = sellers.find((s) => s.id === value);
  return (
    <Popover
      label={tr("Filtrar por persona")}
      className="w-64"
      trigger={() =>
        chosen ? (
          <span className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-(--surface-subtle) pl-1.5 pr-2.5 text-[13px] text-(--ink)">
            <Avatar name={chosen.name} size={22} />
            {chosen.name.split(" ")[0]}
          </span>
        ) : (
          <ToolLabel icon="person">{tr("Persona")}</ToolLabel>
        )
      }
    >
      {() => (
        <>
          <MenuLabel>{tr("Vendedores")}</MenuLabel>
          <MenuItem onClick={() => onChange("all")} icon={<Icon name="accounts" className="size-4" />} hint={value === "all" ? "✓" : undefined}>
            {tr("Todo el equipo")}
          </MenuItem>
          {sellers.map((s) => (
            <MenuItem key={s.id} onClick={() => onChange(s.id)} icon={<Avatar name={s.name} size={16} />} hint={value === s.id ? "✓" : undefined}>
              {s.name}
            </MenuItem>
          ))}
        </>
      )}
    </Popover>
  );
}

/** «Filtrar»: origen y solo con alertas. */
export function FilterMenu({
  origins,
  origin,
  setOrigin,
  onlyAlerts,
  setOnlyAlerts,
  alertCount,
}: {
  origins: CrmOption[] | null;
  origin: string;
  setOrigin: (v: string) => void;
  onlyAlerts: boolean;
  setOnlyAlerts: (v: boolean) => void;
  alertCount: number;
}) {
  const tr = useTr(CRM_BOARD);
  const active = (origin !== "all" ? 1 : 0) + (onlyAlerts ? 1 : 0);
  return (
    <Popover label={tr("Filtrar")} className="w-72" trigger={() => <ToolLabel icon="filter" active={active > 0} count={active}>{tr("Filtrar")}</ToolLabel>}>
      {() => (
        <div className="space-y-1">
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-xs text-(--ink)">
            <span>
              {tr("Solo con alertas")}
              <span className="block text-[11px] text-(--ink-muted)">{tr("{n} con seguimiento vencido o para hoy", { n: alertCount })}</span>
            </span>
            <Switch size="sm" checked={onlyAlerts} onChange={setOnlyAlerts} label={tr("Solo con alertas")} />
          </label>
          {origins && (
            <>
              <MenuSeparator />
              <MenuLabel>{tr("Origen")}</MenuLabel>
              <div className="flex flex-wrap gap-1.5 px-2.5 pb-2">
                {[{ code: "all", label: tr("Todos") }, ...origins].map((o) => (
                  <button
                    key={o.code}
                    type="button"
                    onClick={() => setOrigin(o.code)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                      origin === o.code ? "border-(--maya-neutral-black) bg-(--maya-neutral-black) !text-white" : "border-(--border-card) text-(--ink-muted) hover:text-(--ink)",
                    )}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </>
          )}
          {active > 0 && (
            <>
              <MenuSeparator />
              <MenuItem
                keepOpen
                onClick={() => {
                  setOrigin("all");
                  setOnlyAlerts(false);
                }}
              >
                {tr("Quitar filtros")}
              </MenuItem>
            </>
          )}
        </div>
      )}
    </Popover>
  );
}

/** «…»: abrir o plegar todos los grupos. */
export function MoreMenu({ onExpandAll, onCollapseAll }: { onExpandAll: () => void; onCollapseAll: () => void }) {
  const tr = useTr(CRM_BOARD);
  return (
    <Popover label={tr("Más opciones")} align="right" trigger={() => <span className="flex size-8 items-center justify-center rounded-lg text-(--ink-muted) hover:bg-(--surface-canvas) hover:text-(--ink)"><Icon name="dots" className="size-4" /></span>}>
      {() => (
        <>
          <MenuItem onClick={onExpandAll}>{tr("Abrir todos los grupos")}</MenuItem>
          <MenuItem onClick={onCollapseAll}>{tr("Plegar todos los grupos")}</MenuItem>
        </>
      )}
    </Popover>
  );
}
