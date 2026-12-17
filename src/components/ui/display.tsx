"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "./cn";
import { SPRING, prefersReducedMotion } from "@/lib/motion";
import { initials } from "@/lib/initials";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";

// ---------------------------------------------------------------------------
// AnimatedNumber (odómetro)
// ---------------------------------------------------------------------------
const DIGITS = "0123456789";

/**
 * Número tipo odómetro: cada dígito gira en la dirección del cambio. La primera vez que se ve, cuenta desde cero.
 * `format`: "number" | "money" (MXN sin decimales) | "percent".
 */
export function AnimatedNumber({
  value,
  format = "number",
  decimals = 0,
  prefix = "",
  suffix = "",
  className,
}: {
  value: number;
  format?: "number" | "money" | "percent";
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion() || typeof IntersectionObserver === "undefined") return setSeen(true);
    const io = new IntersectionObserver(([e]) => e.isIntersecting && (setSeen(true), io.disconnect()), { threshold: 0.6 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const text =
    format === "money"
      ? new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: decimals }).format(seen ? value : 0)
      : format === "percent"
        ? `${(seen ? value : 0).toFixed(decimals)}%`
        : new Intl.NumberFormat("es-MX", { maximumFractionDigits: decimals, minimumFractionDigits: decimals }).format(seen ? value : 0);
  const chars = `${prefix}${text}${suffix}`.split("");

  return (
    <span ref={ref} className={cn("inline-flex tabular-nums", className)} aria-label={`${prefix}${text}${suffix}`}>
      {chars.map((c, i) => {
        const key = chars.length - i; // estable desde la derecha
        if (!DIGITS.includes(c)) {
          return (
            <span key={`s${key}`} aria-hidden>
              {c}
            </span>
          );
        }
        const d = Number(c);
        return (
          <span key={`d${key}`} aria-hidden className="relative inline-block h-[1.15em] overflow-hidden leading-[1.15em]" style={{ width: "0.62em" }}>
            <span
              className="absolute left-0 top-0 flex flex-col items-center"
              style={{
                width: "100%",
                transform: `translateY(-${d * 1.15}em)`,
                transition: `transform ${SPRING.smooth.ms + 120}ms ${SPRING.smooth.ease} ${Math.min(i, 8) * 25}ms`,
              }}
            >
              {DIGITS.split("").map((n) => (
                <span key={n} className="h-[1.15em]">
                  {n}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

// ---------------------------------------------------------------------------
// MetricCard
// ---------------------------------------------------------------------------
/** Tarjeta de una cifra: número que rueda, contexto y chip de cambio (verde sube / rojo baja). */
export function MetricCard({
  label,
  value,
  format = "number",
  context,
  change,
  icon,
  className,
}: {
  label: string;
  value: number;
  format?: "number" | "money" | "percent";
  context?: React.ReactNode;
  /** Cambio en porcentaje contra el periodo anterior. */
  change?: number | null;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card)", className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-(--ink-muted)">{label}</p>
        {icon && <span className="text-(--ink-muted)">{icon}</span>}
      </div>
      <p className="mt-2 text-2xl font-medium tracking-tight text-(--ink) sm:text-3xl">
        <AnimatedNumber value={value} format={format} />
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-(--ink-muted)">
        {typeof change === "number" && (
          <span className={cn("rounded-full px-2 py-0.5 font-medium tabular-nums", change >= 0 ? "bg-ok/10 text-ok" : "bg-danger/10 text-danger")}>
            {change >= 0 ? "▲" : "▼"} {Math.abs(change).toFixed(0)}%
          </span>
        )}
        {context}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Avatar
// ---------------------------------------------------------------------------
const TONES = ["#252525", "#5B5A56", "#3F5D45", "#3D5A80", "#8A6A3B", "#6E4F6B"];
function toneFor(seed: string) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

export function Avatar({ name, size = 32, className, ring }: { name: string; size?: number; className?: string; ring?: boolean }) {
  return (
    <span
      title={name}
      aria-label={name}
      className={cn("inline-flex shrink-0 select-none items-center justify-center rounded-full font-medium !text-white", ring && "ring-2 ring-white", className)}
      style={{ width: size, height: size, fontSize: Math.max(9, size * 0.36), backgroundColor: toneFor(name) }}
    >
      {initials(name, "")}
    </span>
  );
}

/** Avatares encimados con «+N»; al pasar el mouse se abren en abanico. */
export function AvatarGroup({ names, max = 4, size = 28 }: { names: string[]; max?: number; size?: number }) {
  const shown = names.slice(0, max);
  const rest = names.length - shown.length;
  return (
    <span className="group/avatars inline-flex items-center" aria-label={names.join(", ")}>
      {shown.map((n, i) => (
        <span
          key={n + i}
          className="transition-[margin] duration-300 group-hover/avatars:!ml-0.5"
          style={{ marginLeft: i === 0 ? 0 : -size * 0.22, zIndex: shown.length - i, transitionTimingFunction: SPRING.snappy.ease }}
        >
          <Avatar name={n} size={size} ring />
        </span>
      ))}
      {rest > 0 && (
        <span
          className="inline-flex items-center justify-center rounded-full bg-(--surface-subtle) font-medium text-(--ink-muted) ring-2 ring-white"
          style={{ width: size, height: size, marginLeft: -size * 0.22, fontSize: size * 0.34 }}
        >
          +{rest}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------
/** Bloques que pulsan en ola mientras carga. */
export function Skeleton({ className, delay = 0 }: { className?: string; delay?: number }) {
  return <span aria-hidden className={cn("block animate-pulse rounded-lg bg-(--surface-subtle) motion-reduce:animate-none", className)} style={{ animationDelay: `${delay}ms` }} />;
}

export function SkeletonRows({ rows = 5, columns = 5 }: { rows?: number; columns?: number }) {
  const tr = useTr(UI);
  return (
    <div role="status" aria-label={tr("Cargando")} className="space-y-3 p-4">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex items-center gap-4">
          <Skeleton className="h-8 w-56" delay={r * 90} />
          {Array.from({ length: columns }).map((__, c) => (
            <Skeleton key={c} className="h-6 flex-1" delay={r * 90 + c * 40} />
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// EmptyState
// ---------------------------------------------------------------------------
const EMPTY_ICONS = {
  empty: <path d="M4 7h16M4 12h10M4 17h7" strokeLinecap="round" />,
  search: <path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3" strokeLinecap="round" />,
  locked: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
    </>
  ),
} as const;

/**
 * Estado vacío (ADR-084): qué es, por qué está vacío y qué hacer. `variant` elige el ícono: «empty» (todavía no
 * hay nada), «search» (búsqueda o filtros sin resultados: ofrece quitarlos), «locked» (sin permiso: a quién pedirlo).
 */
export function EmptyState({
  icon,
  variant = "empty",
  title,
  description,
  action,
  className,
  compact,
}: {
  icon?: React.ReactNode;
  variant?: keyof typeof EMPTY_ICONS;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  compact?: boolean;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const f = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(f);
  }, []);
  return (
    <div
      className={cn("flex flex-col items-center text-center", compact ? "px-4 py-6" : "px-8 py-14", className)}
      style={{ opacity: shown ? 1 : 0, transform: shown ? "none" : "translateY(6px)", transition: `opacity 220ms ease, transform ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}` }}
    >
      <span className={cn("flex items-center justify-center bg-(--surface-subtle) text-(--ink-muted)", compact ? "size-9 rounded-[12px]" : "size-12 rounded-[14px]")}>
        {icon ?? (
          <svg className={compact ? "size-4" : "size-5"} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
            {EMPTY_ICONS[variant]}
          </svg>
        )}
      </span>
      <p className={cn("font-medium text-(--ink)", compact ? "mt-2 text-xs" : "mt-3 text-sm")}>{title}</p>
      {description && <p className={cn("max-w-sm text-(--ink-muted)", compact ? "mt-0.5 text-xs" : "mt-1 text-table")}>{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// StatFilter · SegmentBar · SelectionBar (rediseño de inventario, UX-1)
// ---------------------------------------------------------------------------
export type StatTone = "ok" | "warning" | "info" | "neutral";

const STAT_TONE: Record<StatTone, { base: string; active: string; text: string; bar: string }> = {
  ok: { base: "bg-ok/8 hover:bg-ok/12", active: "bg-ok/15 ring-2 ring-ok/50", text: "text-ok", bar: "bg-ok" },
  warning: { base: "bg-warning/10 hover:bg-warning/15", active: "bg-warning/20 ring-2 ring-warning/50", text: "text-warning", bar: "bg-warning" },
  info: { base: "bg-info/8 hover:bg-info/12", active: "bg-info/15 ring-2 ring-info/50", text: "text-info", bar: "bg-info" },
  neutral: { base: "bg-(--surface-subtle) hover:bg-(--surface-subtle)/70", active: "bg-(--surface-subtle) ring-2 ring-(--ink)/30", text: "text-(--ink)", bar: "bg-(--ink-muted)" },
};

/**
 * Cifra que también es filtro: tocarla filtra la lista por ese estado y tocarla otra vez lo quita.
 * Úsala en fila (2–4) arriba de una lista; `hint` da contexto corto («3 vencen pronto»).
 */
export function StatFilter({
  label,
  value,
  hint,
  tone = "neutral",
  active = false,
  onClick,
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: StatTone;
  active?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  const t = STAT_TONE[tone];
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex min-w-0 flex-col items-start rounded-(--radius-card) px-4 py-3 text-left transition-[background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--focus-ring)",
        active ? t.active : t.base,
        className,
      )}
    >
      <span className={cn("text-xs font-medium", t.text)}>{label}</span>
      <span className={cn("mt-0.5 text-2xl font-medium tabular-nums tracking-tight", t.text)}>{value}</span>
      {hint && <span className={cn("mt-0.5 truncate text-xs opacity-90", t.text)}>{hint}</span>}
    </button>
  );
}

/** Barra partida en tramos de color (p. ej. disponible / apartada / en pedido). Los tramos en 0 no se dibujan. */
export function SegmentBar({
  segments,
  label,
  className,
}: {
  segments: { value: number; tone: StatTone; label: string }[];
  label?: string;
  className?: string;
}) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0);
  return (
    <div
      role="img"
      aria-label={label ?? segments.filter((s) => s.value > 0).map((s) => `${s.value} ${s.label}`).join(", ")}
      className={cn("flex h-1.5 w-full overflow-hidden rounded-full bg-(--surface-subtle)", className)}
    >
      {total > 0 &&
        segments.filter((s) => s.value > 0).map((s) => (
          <span key={s.label} className={cn("h-full transition-[width] duration-300", STAT_TONE[s.tone].bar)} style={{ width: `${(s.value / total) * 100}%` }} />
        ))}
    </div>
  );
}

/**
 * Barra de acciones para lo seleccionado: aparece pegada abajo mientras hay algo elegido.
 * `children` son los botones (usa variant="secondary" sobre fondo oscuro con `inverse` o el primario claro).
 */
export function SelectionBar({ summary, onClear, children, className }: { summary: React.ReactNode; onClear: () => void; children: React.ReactNode; className?: string }) {
  const tr = useTr(UI);
  return (
    <div
      role="region"
      aria-label={tr("Acciones de lo seleccionado")}
      className={cn("sticky bottom-4 z-30 flex flex-wrap items-center gap-2 rounded-(--radius-card) bg-(--maya-neutral-black) px-4 py-3 text-white shadow-(--shadow-card)", className)}
      style={{ animation: `maya-pop ${SPRING.snappy.ms}ms ${SPRING.snappy.ease}` }}
    >
      <span className="text-sm font-medium tabular-nums">{summary}</span>
      <button type="button" onClick={onClear} className="rounded-full px-2 py-1 text-xs text-white/70 hover:bg-white/10 hover:text-white">{tr("Quitar selección")}</button>
      <span className="ml-auto flex flex-wrap items-center gap-2">{children}</span>
    </div>
  );
}
