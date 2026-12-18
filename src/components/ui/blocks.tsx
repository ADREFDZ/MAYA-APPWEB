import Link from "next/link";
import { Icon, type AnyIcon } from "@/components/layout/icons";
import { cn } from "./cn";
import { EmptyState } from "./display";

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
    <div role="img" aria-label={text} title={mini ? text : undefined} className={className}>
      <div className={cn("grid auto-cols-fr grid-flow-col", mini ? "gap-0.5" : "gap-1")}>
        {steps.map((s, i) => {
          const state = i < current ? "done" : i === current ? "now" : "todo";
          return (
            <div key={`${i}-${s}`} className="flex min-w-0 flex-col gap-1.5">
              <span className={cn("maya-slab", mini && "maya-slab-mini", `maya-slab-${state}`)} />
              {!mini && (
                <span className={cn("hidden truncate text-xs sm:block", state === "now" ? "font-medium text-(--ink)" : state === "done" ? "text-(--ink)" : "text-(--ink-muted)")}>
                  {s}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {/* En celular los seis nombres no caben: se dice el paso actual debajo. */}
      {!mini && <span aria-hidden className="mt-1.5 block text-xs font-medium text-(--ink) sm:hidden">{text}</span>}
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
   * título), status (abajo), meta (abajo, en gris), foot (al pie, a todo el ancho: controles como precios
   * editables). Sin `card` la columna solo aparece en la tabla; con `className: "hidden"` solo en la tarjeta.
   */
  card?: "title" | "amount" | "sub" | "status" | "meta" | "foot";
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
  rowClassName,
  select,
}: {
  rows: T[];
  columns: DataColumn<T>[];
  /**
   * Selección con casillas (p. ej. «crear OC con las seleccionadas»): una columna al inicio en la tabla y la casilla
   * en la esquina de la tarjeta. `can` dice qué filas se pueden elegir; la casilla del encabezado elige las visibles.
   */
  select?: { selected: Set<string>; onChange: (next: Set<string>) => void; can?: (row: T) => boolean; label: (row: T) => string; allLabel: string };
  /** Clase extra por fila (p. ej. `maya-row-flash` cuando llega un cambio en tiempo real). */
  rowClassName?: (row: T) => string | false | undefined;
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
  const selectable = select ? rows.filter((r) => select.can?.(r) ?? true) : [];
  const toggle = (r: T) => {
    if (!select) return;
    const id = rowKey(r);
    const next = new Set(select.selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    select.onChange(next);
  };
  const box = (r: T) =>
    select && (select.can?.(r) ?? true) ? (
      <input type="checkbox" aria-label={select.label(r)} className="relative z-[2] size-4 accent-(--maya-neutral-black)" checked={select.selected.has(rowKey(r))} onChange={() => toggle(r)} onClick={(e) => e.stopPropagation()} />
    ) : null;
  const tableColumns: DataColumn<T>[] = select
    ? [
        {
          key: "__select",
          header: (
            <input
              type="checkbox"
              aria-label={select.allLabel}
              className="size-4 accent-(--maya-neutral-black)"
              disabled={!selectable.length}
              checked={selectable.length > 0 && selectable.every((r) => select.selected.has(rowKey(r)))}
              onChange={(e) => select.onChange(e.target.checked ? new Set(selectable.map(rowKey)) : new Set())}
            />
          ),
          className: "w-10 !pr-0",
          cell: (r) => box(r),
        },
        ...columns,
      ]
    : columns;
  // Con enlace, la tarjeta es un bloque y el título lleva el enlace «estirado» a toda la tarjeta: así los enlaces de
  // otras columnas (pedido, OC…) no quedan anidados dentro de otro enlace.
  const cardWrap = (row: T, cls: string, children: React.ReactNode) =>
    href ? (
      <div className={cn(cls, "relative [&_a:not([data-card-link])]:relative [&_a:not([data-card-link])]:z-[1] [&_button]:relative [&_button]:z-[1]")}>{children}</div>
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
              {tableColumns.map((c) => (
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
                <tr key={rowKey(r)} className={cn("relative [&:last-child>td]:border-b-0", clickable && "cursor-pointer hover:bg-(--surface-canvas)", select?.selected.has(rowKey(r)) && "bg-(--surface-subtle)", rowClassName?.(r))}>
                  {tableColumns.map((c, i) => {
                    // La primera celda lleva el enlace o botón «estirado» a toda la fila; los demás controles quedan encima.
                    const stretch = "after:absolute after:inset-0 after:content-['']";
                    const first = i === (select ? 1 : 0);
                    const lead = first && href ? (
                      <Link href={href(r)} className={cn("focus-visible:outline-offset-4", stretch)}>{c.cell(r)}</Link>
                    ) : first && onRowClick ? (
                      <button type="button" onClick={() => onRowClick(r)} className={cn("text-left", stretch)}>{c.cell(r)}</button>
                    ) : (
                      c.cell(r)
                    );
                    return (
                      <td key={c.key} className={cn("border-b border-(--border-card) px-4 py-3 align-middle text-(--ink)", !first && clickable && "[&_a]:relative [&_a]:z-[1] [&_button]:relative [&_button]:z-[1]", c.align === "right" && "text-right tabular-nums", c.className)}>
                        {first && thumb ? (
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
          const title = pick("title"), amount = pick("amount"), sub = pick("sub"), status = pick("status"), meta = pick("meta"), foot = pick("foot");
          return (
            <li key={rowKey(r)}>
              {cardWrap(r, "block rounded-[16px] border border-(--border-card) bg-white p-3.5 shadow-(--shadow-card)", <>
                <span className="flex gap-3">
                  {select && <span className="flex shrink-0 pt-0.5">{box(r)}</span>}
                  {thumb && <Thumb src={thumb(r)} size={44} />}
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0 font-medium text-(--ink)">
                        {title.map((c, i) =>
                          href && i === 0 ? (
                            <Link key={c.key} href={href(r)} data-card-link className="block truncate after:absolute after:inset-0 after:rounded-[16px] after:content-[''] focus-visible:outline-offset-4">{c.cell(r)}</Link>
                          ) : (
                            <span key={c.key} className="block truncate">{c.cell(r)}</span>
                          ),
                        )}
                      </span>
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
                </span>
                {/* Al pie, a todo el ancho de la tarjeta (debajo de la foto también). */}
                {foot.map((c) => <span key={c.key} className="mt-3 block">{c.cell(r)}</span>)}
              </>)}
            </li>
          );
        })}
      </ul>
      {footer && <div className="mt-2.5 text-xs text-(--ink-muted)">{footer}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Secciones, listas de acción, barras y columnas (Inicio por rol, ADR-086)
// ---------------------------------------------------------------------------
export type BlockTone = "danger" | "warning" | "info" | "ok" | "neutral";
export const TONE_BG: Record<BlockTone, string> = {
  danger: "bg-danger/10 text-danger",
  warning: "bg-warning/15 text-warning",
  info: "bg-info/10 text-info",
  ok: "bg-ok/10 text-ok",
  neutral: "bg-(--surface-subtle) text-(--ink-muted)",
};
const BAR_BG: Record<BlockTone | "ink", string> = { ink: "bg-(--maya-neutral-black)", danger: "bg-danger", warning: "bg-warning", info: "bg-info", ok: "bg-ok", neutral: "bg-(--ink-muted)/50" };

/** Tarjeta de sección: título, una línea de contexto y «Ver todo». Inicio, resúmenes y tableros. */
export function SectionCard({ title, sub, href, linkLabel, children, delay = 0, className }: { title: string; sub?: string; href?: string; linkLabel?: string; children: React.ReactNode; delay?: number; className?: string }) {
  return (
    <section className={cn("maya-stagger flex flex-col rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)", className)} style={{ animationDelay: `${delay}ms` }}>
      <header className="flex items-start justify-between gap-3 px-5 pb-2 pt-4">
        <div className="min-w-0">
          <h2 className="text-base font-medium text-(--ink)">{title}</h2>
          {sub && <p className="mt-0.5 text-xs text-(--ink-muted)">{sub}</p>}
        </div>
        {href && linkLabel && (
          <Link href={href} className="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)">
            {linkLabel}
          </Link>
        )}
      </header>
      <div className="flex-1 px-5 pb-4">{children}</div>
    </section>
  );
}

export type ActionItem = { key: string; icon: AnyIcon; tone: BlockTone; title: string; sub?: string; href: string; action?: string };

/** «Tu día»: lo que pide acción, cada cosa con su botón. */
export function ActionList({ items, empty }: { items: ActionItem[]; empty: string }) {
  if (items.length === 0) return <EmptyLine>{empty}</EmptyLine>;
  return (
    <ul className="divide-y divide-(--border-card)">
      {items.map((a, i) => (
        <li key={a.key} className="maya-row-in" style={{ animationDelay: `${120 + i * 45}ms` }}>
          <Link href={a.href} className="group -mx-2 flex items-center gap-3 rounded-[12px] px-2 py-2.5 transition-colors hover:bg-(--surface-canvas)">
            <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-[10px]", TONE_BG[a.tone])}>
              <Icon name={a.icon} className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-table font-medium text-(--ink)">{a.title}</span>
              {a.sub && <span className="block truncate text-xs text-(--ink-muted)">{a.sub}</span>}
            </span>
            {a.action && (
              <span className="shrink-0 rounded-full border border-(--border-card) bg-white px-3 py-1 text-xs font-medium text-(--ink) transition-colors group-hover:border-(--ink)/20">
                {a.action}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Un dato del documento: etiqueta gris, valor y líneas de detalle (DocSub). */
export function DocField({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-(--ink-muted)">{label}</dt>
      <dd className="mt-1 text-base font-medium text-(--ink)">{children}</dd>
    </div>
  );
}

export function DocSub({ children }: { children: React.ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return <span className="mt-0.5 block whitespace-pre-line text-table font-normal text-(--ink-muted)">{children}</span>;
}

/**
 * Documento a dos columnas (pedido, cotización, remisión): a la izquierda datos y contenido, a la derecha resumen y
 * actividad. Cada columna crece por su cuenta (sin huecos). En celular es una sola columna y el orden lo dan las
 * clases `max-lg:order-N` de cada tarjeta: datos, resumen, contenido, actividad.
 */
export function DocColumns({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)] lg:items-start">{children}</div>;
}

/** Una columna de `DocColumns`; `sticky` deja la columna a la vista al bajar (p. ej. el resumen al editar). */
export function DocColumn({ sticky, children }: { sticky?: boolean; children: React.ReactNode }) {
  return <div className={cn("contents lg:flex lg:min-w-0 lg:flex-col lg:gap-5", sticky && "lg:sticky lg:top-4")}>{children}</div>;
}

export type TotalRow = {
  key: string;
  label: React.ReactNode;
  value: React.ReactNode;
  /** total: renglón grande con línea arriba; ok: cobrado (verde); muted: detalle en gris. */
  kind?: "default" | "total" | "ok" | "muted";
};

/**
 * Totales de un documento (subtotal, IVA, total, cobrado y saldo) con barra opcional de lo cobrado. Pedido,
 * cotización y remisión usan el mismo bloque para que las cifras se lean igual en toda la app.
 */
export function Totals({ rows, meter, className }: { rows: TotalRow[]; meter?: { pct: number; label: string; tone?: BlockTone | "ink"; hint?: React.ReactNode }; className?: string }) {
  const pct = meter ? Math.max(0, Math.min(100, meter.pct)) : 0;
  return (
    <div className={className}>
      <dl className="space-y-2.5 text-table tabular-nums">
        {rows.map((r) => (
          <div
            key={r.key}
            className={cn(
              "flex items-baseline justify-between gap-4",
              r.kind === "total" && "border-t border-(--border-card) pt-3 text-base font-medium text-(--ink) first:border-t-0 first:pt-0",
              r.kind === "ok" && "text-ok",
              r.kind === "muted" && "text-xs text-(--ink-muted)",
              (!r.kind || r.kind === "default") && "text-(--ink)",
            )}
          >
            <dt className={cn("min-w-0", (!r.kind || r.kind === "default") && "text-(--ink-muted)")}>{r.label}</dt>
            <dd className="shrink-0 text-right">{r.value}</dd>
          </div>
        ))}
      </dl>
      {meter && (
        <div className="mt-4">
          <div className="h-2 overflow-hidden rounded-full bg-(--surface-subtle)" role="progressbar" aria-label={meter.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
            <div className={cn("maya-bar-grow h-full rounded-full", BAR_BG[meter.tone ?? "ink"])} style={{ width: `${pct}%` }} />
          </div>
          {meter.hint && <p className="mt-2 text-xs text-(--ink-muted)">{meter.hint}</p>}
        </div>
      )}
    </div>
  );
}

/** Barra con etiqueta y cifra (metas, embudo, vendedores, inventario). */
export function Meter({ label, value, pct, tone = "ink", delay = 0, href, hint }: { label: React.ReactNode; value: React.ReactNode; pct: number; tone?: BlockTone | "ink"; delay?: number; href?: string; hint?: React.ReactNode }) {
  const body = (
    <>
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-table">
        <span className="min-w-0 truncate text-(--ink)">{label}</span>
        <span className="shrink-0 font-medium tabular-nums text-(--ink)">{value}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-(--surface-subtle)">
        <div className={cn("maya-bar-grow h-full rounded-full", BAR_BG[tone])} style={{ width: `${Math.max(0, Math.min(100, pct))}%`, animationDelay: `${delay}ms` }} />
      </div>
      {hint && <p className="mt-1 text-xs text-(--ink-muted)">{hint}</p>}
    </>
  );
  return href ? (
    <Link href={href} className="-mx-2 block rounded-[12px] px-2 py-1.5 transition-colors hover:bg-(--surface-canvas)">{body}</Link>
  ) : (
    <div className="py-1.5">{body}</div>
  );
}

/** Columnas de dos series (p. ej. vendido y cobrado por semana); crecen al cargar. */
export function ColumnChart({ weeks, labels, format }: { weeks: { label: string; a: number; b: number }[]; labels: [string, string]; format: (n: number) => string }) {
  const max = Math.max(1, ...weeks.flatMap((w) => [w.a, w.b]));
  return (
    <div>
      <div className="flex h-44 items-end gap-4 pt-2" role="img" aria-label={weeks.map((w) => `${w.label}: ${labels[0]} ${format(w.a)}, ${labels[1]} ${format(w.b)}`).join(". ")}>
        {weeks.map((w, i) => (
          <div key={w.label} className="flex h-full flex-1 flex-col justify-end gap-1.5">
            <div className="flex flex-1 items-end gap-1">
              {[w.a, w.b].map((v, j) => (
                <div key={j} className="group/col relative flex h-full flex-1 items-end">
                  <div
                    title={`${labels[j]}: ${format(v)}`}
                    className={cn("maya-col-grow w-full rounded-t-[6px] rounded-b-[2px]", j === 0 ? "bg-(--maya-neutral-black)" : "bg-(--maya-warm-gray-1)")}
                    style={{ height: v > 0 ? `${Math.max(3, (v / max) * 100)}%` : "2px", animationDelay: `${150 + i * 90 + j * 40}ms` }}
                  />
                </div>
              ))}
            </div>
            <p className="truncate text-center text-xs text-(--ink-muted)">{w.label}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 flex items-center gap-4 text-xs text-(--ink-muted)">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-(--maya-neutral-black)" />{labels[0]}</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-(--maya-warm-gray-1)" />{labels[1]}</span>
      </p>
    </div>
  );
}

/** Renglón simple: título, subtítulo y algo a la derecha (estado, monto, avance). */
export function ListRow({ href, title, sub, right, delay = 0 }: { href: string; title: string; sub?: string; right?: React.ReactNode; delay?: number }) {
  return (
    <li className="maya-row-in" style={{ animationDelay: `${delay}ms` }}>
      <Link href={href} className="-mx-2 flex items-center gap-3 rounded-[12px] px-2 py-2.5 transition-colors hover:bg-(--surface-canvas)">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-table font-medium text-(--ink)">{title}</span>
          {sub && <span className="block truncate text-xs text-(--ink-muted)">{sub}</span>}
        </span>
        {right && <span className="flex shrink-0 items-center gap-3">{right}</span>}
      </Link>
    </li>
  );
}

/** Vacío dentro de una tarjeta de sección (usa EmptyState compacto). */
export function EmptyLine({ children }: { children: React.ReactNode }) {
  return <EmptyState compact className="rounded-[14px] bg-(--surface-canvas)" title={children} />;
}

/** Acceso a una pantalla en un panel de inicio (Administración, Configuración del ERP): ícono, nombre y para qué sirve. */
export function LinkTile({ href, icon, title, description, openLabel, delay = 0 }: { href: string; icon: React.ReactNode; title: string; description?: string; openLabel: string; delay?: number }) {
  return (
    <Link
      href={href}
      className="maya-stagger group flex flex-col rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card) transition-all duration-200 hover:-translate-y-0.5 hover:shadow-(--shadow-floating)"
      style={{ animationDelay: `${delay}ms` }}
    >
      <span className="flex size-11 items-center justify-center rounded-2xl bg-(--surface-subtle) text-(--ink) transition-colors group-hover:bg-(--maya-neutral-black) group-hover:!text-white">{icon}</span>
      <p className="mt-4 text-sm font-medium text-(--ink)">{title}</p>
      {description && <p className="mt-1 flex-1 text-xs text-(--ink-muted)">{description}</p>}
      <p className="mt-4 text-xs font-medium text-(--ink)">
        {openLabel} <span className="inline-block transition-transform group-hover:translate-x-1">→</span>
      </p>
    </Link>
  );
}
