"use client";

import { Children, isValidElement, useState } from "react";
import { cn } from "./cn";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";

/**
 * Aviso de MAYA (ADR-064): ícono + título corto + explicación + acción opcional.
 *
 * Tonos según la gravedad:
 *  - danger  (crítico): algo bloquea la operación. No se puede cerrar.
 *  - warning (atención): falta algo para avanzar.
 *  - info    (información): solo informa; se puede cerrar con «onDismiss».
 *  - ok      (listo): confirma algo que ya pasó.
 * `progress` lo convierte en aviso de progreso (p. ej. anticipo cobrado / mínimo).
 * Varios avisos van dentro de <NoticeStack>: se ordenan por gravedad y, si son más de dos, se agrupan.
 */
export type NoticeTone = "danger" | "warning" | "info" | "ok";

const TONE: Record<NoticeTone, { icon: string; bar: string; rank: number; role: "alert" | "status" }> = {
  danger: { icon: "bg-danger/10 text-danger", bar: "bg-danger", rank: 0, role: "alert" },
  warning: { icon: "bg-warning/15 text-warning", bar: "bg-warning", rank: 1, role: "status" },
  info: { icon: "bg-info/10 text-info", bar: "bg-info", rank: 2, role: "status" },
  ok: { icon: "bg-ok/10 text-ok", bar: "bg-ok", rank: 3, role: "status" },
};

const ICON: Record<NoticeTone | "progress", React.ReactNode> = {
  danger: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </>
  ),
  warning: <path d="M12 4 3 19.5h18zM12 10v4.5M12 17.2v.3" />,
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 7.8v.3" />
    </>
  ),
  ok: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8.5 12.2 2.4 2.4 4.6-4.8" />
    </>
  ),
  progress: (
    <>
      <circle cx="12" cy="13" r="7.5" />
      <path d="M12 9v4l2.5 1.5M10 3.5h4" />
    </>
  ),
};

export function Notice({
  tone = "info",
  title,
  children,
  action,
  onDismiss,
  progress,
  className,
}: {
  tone?: NoticeTone;
  title: React.ReactNode;
  /** Explicación de una línea (qué pasa y qué hacer). */
  children?: React.ReactNode;
  /** Botón para resolverlo ahí mismo. */
  action?: React.ReactNode;
  /** Solo avisos informativos: se pueden cerrar. */
  onDismiss?: () => void;
  /** Aviso de progreso: barra «value de max». */
  progress?: { value: number; max: number; label?: React.ReactNode };
  className?: string;
}) {
  const tr = useTr(UI);
  const t = TONE[tone];
  const pct = progress && progress.max > 0 ? Math.max(0, Math.min(100, (progress.value / progress.max) * 100)) : 0;
  return (
    <div
      role={t.role}
      className={cn("flex flex-wrap items-start gap-x-3 gap-y-2 rounded-xl border border-(--border-card) bg-white px-4 py-3 shadow-xs", className)}
      style={{ animation: "maya-fade-up 200ms ease-out" }}
    >
      <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", t.icon)}>
        <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {ICON[progress ? "progress" : tone]}
        </svg>
      </span>
      <div className="min-w-[12rem] flex-1 pt-0.5">
        <p className="text-sm font-medium text-(--ink)">{title}</p>
        {children && <div className="mt-0.5 text-table leading-relaxed text-(--ink-muted)">{children}</div>}
        {progress && (
          <div className="mt-2 flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-(--surface-subtle)" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
              <div className={cn("h-full rounded-full transition-[width] duration-500", t.bar)} style={{ width: `${pct}%` }} />
            </div>
            {progress.label && <span className="shrink-0 text-xs tabular-nums text-(--ink-muted)">{progress.label}</span>}
          </div>
        )}
      </div>
      {/* En celular el botón baja a su propia línea, alineado con el texto. */}
      {action && <div className="flex shrink-0 items-center gap-2 self-center max-sm:w-full max-sm:pl-11">{action}</div>}
      {onDismiss && tone === "info" && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={tr("Cerrar aviso")}
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)"
        >
          ✕
        </button>
      )}
    </div>
  );
}

/** Varios avisos: ordenados por gravedad; con más de dos, se muestran los dos más graves y el resto al tocar. */
export function NoticeStack({ children, className, max = 2 }: { children: React.ReactNode; className?: string; /** Cuántos se ven antes de «Ver N avisos más» (en documentos, 1). */ max?: number }) {
  const tr = useTr(UI);
  const [open, setOpen] = useState(false);
  const items = Children.toArray(children)
    .filter((c) => isValidElement(c))
    .sort((a, b) => rankOf(a) - rankOf(b));
  if (!items.length) return null;
  const shown = open || items.length <= max ? items : items.slice(0, max);
  return (
    <div className={cn("space-y-2", className)}>
      {shown}
      {items.length > max && (
        <button type="button" onClick={() => setOpen((o) => !o)} className="px-1 text-xs font-medium text-(--ink-muted) hover:text-(--ink)">
          {open ? tr("Ver menos avisos") : tr("Ver {items} {mas}", { items: items.length - max, mas: items.length - max === 1 ? tr("aviso más") : tr("avisos más") })}
        </button>
      )}
    </div>
  );
}

function rankOf(node: React.ReactNode): number {
  if (!isValidElement(node)) return 9;
  const tone = (node.props as { tone?: NoticeTone }).tone ?? "info";
  return TONE[tone]?.rank ?? 9;
}
