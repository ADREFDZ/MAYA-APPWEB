import Link from "next/link";
import { cn } from "./cn";

/*
 * Componentes base del rediseño (fase 1, rama 3, ADR-084): franja de avance «la placa», tabla que en celular
 * se vuelve tarjetas, indicador y miniatura del material. Sin estado propio: sirven en servidor y en cliente.
 */

// ---------------------------------------------------------------------------
// SlabStrip — avance de un proceso dibujado como tramos de placa
// ---------------------------------------------------------------------------
/**
 * `current` es el paso en curso (0 = el primero). Con `current >= steps.length` todo está hecho.
 * `mini` para listas y tarjetas (sin nombres; el paso actual se dice en `title` para lectores y al pasar el cursor).
 */
export function SlabStrip({
  steps,
  current,
  mini,
  className,
  label,
}: {
  steps: string[];
  current: number;
  mini?: boolean;
  className?: string;
  /** Texto accesible; por omisión «Paso N de M: nombre». */
  label?: string;
}) {
  const done = current >= steps.length;
  const text = label ?? (done ? steps[steps.length - 1] : `${current + 1}/${steps.length} · ${steps[Math.max(0, current)]}`);
  return (
    <div
      role="img"
      aria-label={text}
      title={mini ? text : undefined}
      className={cn("grid auto-cols-fr grid-flow-col", mini ? "gap-0.5" : "gap-1", className)}
    >
      {steps.map((s, i) => {
        const state = i < current ? "done" : i === current ? "now" : "todo";
        return (
          <div key={`${i}-${s}`} className="flex min-w-0 flex-col gap-1.5">
            <span className={cn("maya-slab", mini && "maya-slab-mini", `maya-slab-${state}`)} />
            {!mini && (
              <span className={cn("truncate text-xs", state === "now" ? "font-medium text-(--ink)" : state === "done" ? "text-(--ink)" : "text-(--ink-muted)")}>
                {s}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Thumb — foto del material o ícono de placa
// ---------------------------------------------------------------------------
export function Thumb({ src, alt = "", size = 40, className }: { src?: string | null; alt?: string; size?: number; className?: string }) {
  const radius = size >= 48 ? 12 : size >= 32 ? 10 : 8;
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt={alt} loading="lazy" width={size} height={size} className={cn("shrink-0 bg-(--surface-subtle) object-cover shadow-[inset_0_0_0_1px_var(--border-card)]", className)} style={{ width: size, height: size, borderRadius: radius }} />
    );
  }
  return (
    <span aria-hidden={!alt} aria-label={alt || undefined} className={cn("flex shrink-0 items-center justify-center bg-(--surface-subtle) text-(--ink-muted)", className)} style={{ width: size, height: size, borderRadius: radius }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ width: Math.round(size * 0.4), height: Math.round(size * 0.4) }}>
        <path d="M4 6h16v12H4zM4 10h16" />
      </svg>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Kpi — etiqueta, cifra y una línea de contexto
// ---------------------------------------------------------------------------
export function Kpi({
  label,
  value,
  context,
  attention,
  loading,
  href,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  context?: React.ReactNode;
  /** Pide atención: punto ámbar en la etiqueta y contexto en ámbar. */
  attention?: boolean;
  /** Muestra un esqueleto del mismo tamaño (la pantalla no salta al llegar el dato). */
  loading?: boolean;
  /** Al tocarla abre la lista filtrada. */
  href?: string;
  className?: string;
}) {
  const body = (
    <>
      <p className="flex items-center gap-2 text-table text-(--ink-muted)">
        {attention && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />}
        <span className="truncate">{label}</span>
      </p>
      {loading ? (
        <>
          <span className="mt-2 block h-8 w-2/3 animate-pulse rounded-lg bg-(--surface-subtle)" />
          <span className="mt-2 block h-3 w-1/2 animate-pulse rounded bg-(--surface-subtle)" />
        </>
      ) : (
        <>
          <p className="mt-1.5 truncate text-2xl font-medium tabular-nums tracking-tight text-(--ink)">{value}</p>
          {context && <p className={cn("mt-1 text-xs", attention ? "text-warning" : "text-(--ink-muted)")}>{context}</p>}
        </>
      )}
    </>
  );
  const cls = cn("block min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white px-5 py-4 shadow-(--shadow-card)", className);
  return href ? (
    <Link href={href} className={cn(cls, "transition-shadow hover:shadow-(--shadow-floating)")}>{body}</Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Fila de indicadores: 2 columnas en celular, 4 en escritorio. */
export function KpiRow({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-2 gap-3 lg:grid-cols-4", className)}>{children}</div>;
}

// ---------------------------------------------------------------------------
// DataTable — tabla en escritorio, tarjetas en celular
// ---------------------------------------------------------------------------
export type DataColumn<T> = {
  key: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  align?: "left" | "right";
  /** Ancho o estilo de la columna en la tabla. */
  className?: string;
  /**
   * Lugar en la tarjeta del celular: title (arriba a la izquierda), amount (arriba a la derecha), sub (debajo del
   * título), status (abajo), meta (abajo, en gris). Sin `card` la columna solo aparece en la tabla.
   */
  card?: "title" | "amount" | "sub" | "status" | "meta";
};

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  href,
  onRowClick,
  thumb,
  empty,
  footer,
  className,
}: {
  rows: T[];
  columns: DataColumn<T>[];
  rowKey: (row: T) => string;
  /** Cada fila abre esta dirección. */
  href?: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** Miniatura al inicio de la primera columna y de la tarjeta. */
  thumb?: (row: T) => string | null | undefined;
  /** Lo que se ve sin filas (usa EmptyState). */
  empty?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  if (rows.length === 0 && empty) return <div className={className}>{empty}</div>;
  const pick = (role: NonNullable<DataColumn<T>["card"]>) => columns.filter((c) => c.card === role);
  const cardWrap = (row: T, cls: string, children: React.ReactNode) =>
    href ? (
      <Link href={href(row)} className={cls}>{children}</Link>
    ) : onRowClick ? (
      <button type="button" onClick={() => onRowClick(row)} className={cn(cls, "w-full text-left")}>{children}</button>
    ) : (
      <div className={cls}>{children}</div>
    );

  return (
    <div className={className}>
      {/* Escritorio */}
      <div className="hidden overflow-x-auto rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card) md:block">
        <table className="w-full border-separate border-spacing-0 text-table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cn("whitespace-nowrap border-b border-(--border-card) px-4 py-3 text-xs font-medium text-(--ink-muted)", c.align === "right" ? "text-right" : "text-left", c.className)}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const clickable = Boolean(href || onRowClick);
              return (
                <tr key={rowKey(r)} className={cn("relative [&:last-child>td]:border-b-0", clickable && "cursor-pointer hover:bg-(--surface-canvas)")}>
                  {columns.map((c, i) => {
                    // La primera celda lleva el enlace o botón «estirado» a toda la fila; los demás controles quedan encima.
                    const stretch = "after:absolute after:inset-0 after:content-['']";
                    const lead = i === 0 && href ? (
                      <Link href={href(r)} className={cn("focus-visible:outline-offset-4", stretch)}>{c.cell(r)}</Link>
                    ) : i === 0 && onRowClick ? (
                      <button type="button" onClick={() => onRowClick(r)} className={cn("text-left", stretch)}>{c.cell(r)}</button>
                    ) : (
                      c.cell(r)
                    );
                    return (
                      <td key={c.key} className={cn("border-b border-(--border-card) px-4 py-3 align-middle text-(--ink)", i > 0 && clickable && "[&_a]:relative [&_a]:z-[1] [&_button]:relative [&_button]:z-[1]", c.align === "right" && "text-right tabular-nums", c.className)}>
                        {i === 0 && thumb ? (
                          <div className="flex min-w-0 items-center gap-3">
                            <Thumb src={thumb(r)} size={36} />
                            <div className="min-w-0">{lead}</div>
                          </div>
                        ) : lead}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Celular: tarjetas */}
      <ul className="space-y-2 md:hidden">
        {rows.map((r) => {
          const title = pick("title"), amount = pick("amount"), sub = pick("sub"), status = pick("status"), meta = pick("meta");
          return (
            <li key={rowKey(r)}>
              {cardWrap(r, "flex gap-3 rounded-[16px] border border-(--border-card) bg-white p-3.5 shadow-(--shadow-card)", <>
                {thumb && <Thumb src={thumb(r)} size={44} />}
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0 font-medium text-(--ink)">{title.map((c) => <span key={c.key} className="block truncate">{c.cell(r)}</span>)}</span>
                    {amount.map((c) => <span key={c.key} className="shrink-0 font-medium tabular-nums text-(--ink)">{c.cell(r)}</span>)}
                  </span>
                  {sub.map((c) => <span key={c.key} className="block truncate text-xs text-(--ink-muted)">{c.cell(r)}</span>)}
                  {(status.length > 0 || meta.length > 0) && (
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-(--ink-muted)">
                      {status.map((c) => <span key={c.key}>{c.cell(r)}</span>)}
                      {meta.map((c) => <span key={c.key}>{c.cell(r)}</span>)}
                    </span>
                  )}
                </span>
              </>)}
            </li>
          );
        })}
      </ul>
      {footer && <div className="mt-2.5 text-xs text-(--ink-muted)">{footer}</div>}
    </div>
  );
}
