import { cn } from "./cn";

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

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 pb-2">
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-xs font-medium text-(--ink-muted) mb-1">
            {eyebrow}
          </p>
        )}
        <h1 className="text-2xl font-semibold tracking-tight text-(--ink) sm:text-3xl">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-(--ink-muted)">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      )}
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
        "inline-flex items-center rounded-full border px-3 py-0.5 text-xs font-medium",
        badgeTones[tone],
        className,
      )}
      {...props}
    />
  );
}

export function Alert({
  tone = "info",
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  tone?: Exclude<Tone, "inverse" | "neutral">;
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "rounded-xl border p-4 text-sm font-medium",
        badgeTones[tone],
        className,
      )}
      {...props}
    />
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
