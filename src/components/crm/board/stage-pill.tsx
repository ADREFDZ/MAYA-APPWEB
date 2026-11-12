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
  const pill = (
    <span
      style={{ backgroundColor: active?.color ?? "#7E7C77" }}
      className={cn(
        "flex h-7 w-44 items-center justify-center truncate rounded-md px-2 text-xs font-medium !text-white shadow-xs transition-transform",
        !disabled && "hover:brightness-110 active:scale-95",
        className,
      )}
    >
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
                style={{ backgroundColor: s.color }}
                className={cn(
                  "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium !text-white transition hover:brightness-110",
                  s.code === current && "ring-2 ring-(--ink) ring-offset-1",
                )}
              >
                <span className="truncate">
                  {s.number} · {s.label}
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
