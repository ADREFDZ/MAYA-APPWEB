"use client";

import { cn } from "@/components/ui";
import type { StageDef } from "@/lib/crm/config";
import { MenuLabel, Popover } from "./popover";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { CRM_BOARD } from "@/lib/i18n/phrases/crm-board";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";

/** Etiqueta de etapa con menú para cambiarla (estilo Monday). */
export function StagePill({
  stages,
  current,
  onChange,
  disabled,
  className,
  compact,
}: {
  stages: StageDef[];
  current: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  className?: string;
  /** Solo un botón redondo «Mover a…» (acciones rápidas de la fila). */
  compact?: boolean;
}) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const active = stages.find((s) => s.code === current);
  const color = active?.color ?? "var(--ink-muted)";
  // Etiqueta suave: fondo con un tinte del color de la etapa y texto en el mismo color, más oscuro.
  const pill = (
    <span
      style={{ backgroundColor: `color-mix(in srgb, ${color} 14%, white)`, color: `color-mix(in srgb, ${color} 80%, black)` }}
      className={cn(
        "flex h-7 w-40 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-[transform,filter] duration-150",
        !disabled && "hover:brightness-95 active:scale-[0.97]",
        className,
      )}
    >
      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
      <span className="truncate">{active ? L(active.label) : tr("Sin etapa")}</span>
    </span>
  );
  if (disabled) return compact ? null : pill;
  const trigger = compact ? (
    <span
      title={tr("Mover a otra etapa")}
      className="flex size-7 items-center justify-center rounded-full border border-(--border-card) bg-white text-(--ink-muted) hover:text-(--ink)"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-3.5" aria-hidden>
        <path d="M5 12h14M13 6l6 6-6 6" />
      </svg>
    </span>
  ) : (
    pill
  );

  return (
    <Popover label={tr("Etapa: {name}. Cambiar", { name: active ? L(active.label) : "" })} trigger={() => trigger} className="w-52" align={compact ? "right" : undefined}>
      {(close) => (
        <>
          <MenuLabel>{tr("Mover a")}</MenuLabel>
          <div className="space-y-1">
            {stages.map((s) => (
              <button
                key={s.code}
                type="button"
                role="menuitem"
                onClick={() => {
                  close();
                  if (s.code !== current) onChange(s.code);
                }}
                style={{ backgroundColor: `color-mix(in srgb, ${s.color} 14%, white)`, color: `color-mix(in srgb, ${s.color} 80%, black)` }}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition hover:brightness-95",
                  s.code === current && "ring-1 ring-current",
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} aria-hidden />
                  <span className="truncate">
                    {s.number} · {L(s.label)}
                  </span>
                </span>
                {s.code === current && <span aria-hidden>✓</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </Popover>
  );
}
