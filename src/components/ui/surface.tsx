import { cn } from "./cn";
import { BackLink } from "./back-link";

/** Tarjeta redondeada estilo dashboard SaaS moderno con elevación suave */
export function Card({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-(--radius-card) border border-(--border-card) bg-white p-6 shadow-(--shadow-card)",
        className,
      )}
      {...props}
    />
  );
}

/** Panel secundario o anidado dentro de una tarjeta */
export function Panel({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-(--radius-nested) border border-(--border-card) bg-white",
        className,
      )}
      {...props}
    />
  );
}

export function PanelHeader({
  title,
  actions,
  className,
}: {
  title: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-4 border-b border-(--border-card) px-6 py-4",
        className,
      )}
    >
      <h2 className="text-sm font-medium text-(--ink)">{title}</h2>
      {actions}
    </div>
  );
}

/** Ícono «i» con la explicación en un globo al pasar el cursor o enfocar (sin texto bajo los títulos). */
export function InfoHint({ children }: { children: React.ReactNode }) {
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        aria-label="Más información"
        className="inline-flex size-5 items-center justify-center rounded-full text-(--ink-muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--ink) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--ink)/20"
      >
        <svg viewBox="0 0 20 20" fill="none" className="size-4" aria-hidden="true">
          <circle cx="10" cy="10" r="7.25" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10 9v4.5M10 6.6v.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute left-0 top-full z-50 mt-2 hidden w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-(--border-card) bg-white p-3 text-xs leading-relaxed font-normal text-(--ink-muted) shadow-(--shadow-card) group-hover:block group-focus-within:block"
        style={{ animation: "maya-fade-up 150ms ease-out" }}
      >
        {children}
      </span>
    </span>
  );
}

/**
 * Encabezado de página (ADR-084): título, cuántos hay, una línea de ayuda visible y las acciones. En documentos,
 * `status` (un Badge) va junto al folio y `eyebrow` arriba («Pedido · 14 dic 2026»). Las migas de la barra ya dicen
 * dónde estás: no hace falta «← Volver». En celular las acciones bajan debajo del título.
 */
export function PageHeader({
  eyebrow,
  title,
  count,
  status,
  lead,
  description,
  actions,
  back,
  className,
}: {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  /** Cuántos registros hay (se ve en gris junto al título). */
  count?: number | string | null;
  /** Estado del documento, junto al título. */
  status?: React.ReactNode;
  /** Una línea de ayuda visible debajo del título. */
  lead?: React.ReactNode;
  /** Explicación larga: se ve en el ícono «i». */
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /** «← Volver» arriba del título: regresa a donde venía la persona o, si llegó directo, a `href` («← label»). */
  back?: { href: string; label: string };
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-x-6 gap-y-4 pb-2 sm:flex-nowrap", className)}>
      <div className="min-w-0">
        {back && <BackLink fallback={back.href} fallbackLabel={back.label} className="block w-max" />}
        {eyebrow && <p className="mb-1 text-table text-(--ink-muted)">{eyebrow}</p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="min-w-0 text-2xl font-medium tracking-tight text-(--ink) sm:text-3xl">
            {title}
            {count !== undefined && count !== null && <span className="ml-2 align-baseline text-base font-normal tabular-nums text-(--ink-muted)">{count}</span>}
          </h1>
          {status}
          {description && <InfoHint>{description}</InfoHint>}
        </div>
        {lead && <p className="mt-1 text-sm text-(--ink-muted)">{lead}</p>}
      </div>
      {actions && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0 sm:justify-end">{actions}</div>}
    </div>
  );
}

type Tone = "neutral" | "ok" | "warning" | "danger" | "info" | "inverse";

const badgeTones: Record<Tone, string> = {
  neutral: "bg-(--surface-subtle) text-(--ink-muted) border-transparent",
  ok: "bg-ok/10 text-ok border-ok/20",
  warning: "bg-warning/15 text-warning border-warning/25",
  danger: "bg-danger/10 text-danger border-danger/20",
  info: "bg-info/10 text-info border-info/20",
  inverse: "bg-(--maya-neutral-black) text-white border-transparent",
};

/** Píldoras suaves de estado */
export function Badge({
  tone = "neutral",
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full border px-3 py-0.5 text-xs font-medium",
        badgeTones[tone],
        className,
      )}
      {...props}
    />
  );
}

const ALERT_STYLE: Record<"info" | "ok" | "warning" | "danger", { box: string; icon: string; path: React.ReactNode }> = {
  info: { box: "bg-info/[0.07]", icon: "text-info", path: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8v.01" /></> },
  ok: { box: "bg-ok/[0.08]", icon: "text-ok", path: <path d="m5 12.5 4.5 4.5L19 7.5" /> },
  warning: { box: "bg-warning/[0.12]", icon: "text-warning", path: <path d="M12 4 2.8 19.5h18.4L12 4zM12 10v4.5M12 17v.01" /> },
  danger: { box: "bg-danger/[0.07]", icon: "text-danger", path: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16v.01" /></> },
};

/**
 * Aviso dentro de la pantalla (ADR-091): ícono según el tipo, qué pasa (`title`), la explicación
 * (`children`) y, si aplica, qué hacer (`action`) o cerrarlo (`onClose`). Sin `title`, `children` es el aviso.
 */
export function Alert({
  tone = "info",
  title,
  action,
  onClose,
  closeLabel = "Cerrar aviso",
  className,
  children,
  ...props
}: Omit<React.HTMLAttributes<HTMLDivElement>, "title"> & {
  tone?: Exclude<Tone, "inverse" | "neutral">;
  title?: React.ReactNode;
  action?: React.ReactNode;
  onClose?: () => void;
  closeLabel?: string;
}) {
  const st = ALERT_STYLE[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-[14px] px-3.5 py-3 text-sm", st.box, className)} {...props}>
      <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-[9px] bg-white", st.icon)} aria-hidden>
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          {st.path}
        </svg>
      </span>
      <div className="min-w-0 flex-1 self-center leading-snug">
        {title ? (
          <>
            <p className="font-medium text-(--ink)">{title}</p>
            {children && <div className="mt-0.5 text-table text-(--ink-muted)">{children}</div>}
          </>
        ) : (
          <div className="text-(--ink)">{children}</div>
        )}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
      {onClose && (
        <button type="button" onClick={onClose} aria-label={closeLabel} className="-mr-1 flex size-7 shrink-0 items-center justify-center self-center rounded-full text-(--ink-muted) hover:bg-white/70 hover:text-(--ink)">
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      )}
    </div>
  );
}

export function DataList({
  items,
  className,
}: {
  items: [string, React.ReactNode][];
  className?: string;
}) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-4 sm:grid-cols-2", className)}>
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs font-medium text-ink-muted">{k}</dt>
          <dd className="mt-1 truncate text-sm font-medium text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
