"use client";

import { cn } from "@/components/ui";
import type { StageDef } from "@/lib/crm/config";
import { MenuLabel, Popover } from "./popover";

/** Etiqueta de etapa con menú para cambiarla (estilo Monday). */
export function StagePill({
  stages,
  current,
  onChange,
  disabled,
  className,
}: {
  stages: StageDef[];
  current: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  className?: string;
}) {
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
      <span className="truncate">{active?.label ?? "Sin etapa"}</span>
    </span>
  );
  if (disabled) return pill;

  return (
    <Popover label={`Etapa: ${active?.label ?? ""}. Cambiar`} trigger={() => pill} className="w-52">
      {(close) => (
        <>
          <MenuLabel>Mover a</MenuLabel>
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
                    {s.number} · {s.label}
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
