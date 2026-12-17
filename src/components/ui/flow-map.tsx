import Link from "next/link";
import { cn } from "./cn";

/**
 * Mapa-menú de un espacio (Inicio del ERP y del CRM, ADR-090): tarjetas por área unidas por flechas que
 * cuentan el flujo de trabajo. Cada renglón abre su pantalla; sin `href` (todavía no existe o el rol no
 * puede abrirla) se muestra en gris y sin enlace, para que el mapa siempre se lea completo.
 */
export type FlowLink = { label: string; href?: string };

const Chevron = () => (
  <svg viewBox="0 0 24 24" className="size-3.5 shrink-0 opacity-50" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="m9 6 6 6-6 6" />
  </svg>
);

function Title({ icon, title, className }: { icon: React.ReactNode; title: string; className?: string }) {
  return (
    <h2 className={cn("flex items-center gap-2.5 text-base font-medium text-(--ink)", className)}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-[11px] bg-(--surface-canvas) text-(--ink)" aria-hidden>
        {icon}
      </span>
      {title}
    </h2>
  );
}

function Rows({ links }: { links: FlowLink[] }) {
  return (
    <ul>
      {links.map((l) => (
        <li key={l.label} className="border-t border-(--border-card)">
          {l.href ? (
            <Link href={l.href} className="flex items-center justify-between gap-3 rounded-lg px-1.5 py-2.5 text-sm text-(--ink) transition-colors hover:bg-(--surface-canvas) focus-visible:bg-(--surface-canvas)">
              <span className="min-w-0 truncate">{l.label}</span>
              <Chevron />
            </Link>
          ) : (
            <span aria-disabled className="block px-1.5 py-2.5 text-sm text-(--ink-muted)/60">{l.label}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Tarjeta de un área: ícono, nombre y sus pantallas. `featured`: el centro del flujo (contorno y logo). */
export function FlowCard({ icon, title, links, featured, logo, muted, className }: { icon: React.ReactNode; title: string; links: FlowLink[]; featured?: boolean; logo?: React.ReactNode; muted?: boolean; className?: string }) {
  return (
    <section
      className={cn(
        "flex flex-col rounded-[22px] bg-white px-4 pb-2 pt-4",
        featured ? "shadow-[inset_0_0_0_1.5px_var(--ink),0_24px_50px_-28px_rgba(26,26,26,.35)]" : "shadow-[inset_0_0_0_1px_var(--border-card),var(--shadow-card)]",
        muted && "bg-transparent shadow-none outline-[1.5px] outline-dashed -outline-offset-[1.5px] outline-(--maya-warm-gray-1)",
        className,
      )}
    >
      {logo && <div className="mb-3 flex justify-center">{logo}</div>}
      <Title icon={icon} title={title} className={cn("mb-2.5 px-1", muted && "text-(--ink-muted)")} />
      <Rows links={links} />
    </section>
  );
}

/** Tarjeta ancha (Finanzas): nombre a la izquierda y sus pantallas en columnas de lo que va junto. */
export function FlowWideCard({ icon, title, columns }: { icon: React.ReactNode; title: string; columns: FlowLink[][] }) {
  return (
    <section className="grid gap-2 rounded-[22px] bg-white px-4 pb-2 pt-4 shadow-[inset_0_0_0_1px_var(--border-card),var(--shadow-card)] lg:grid-cols-[150px_1fr]">
      <Title icon={icon} title={title} className="px-1 lg:mt-1.5" />
      <div className="grid gap-x-6 sm:grid-cols-3 [&_li:first-child]:border-t-0 max-sm:[&_ul+ul_li:first-child]:border-t">
        {columns.map((c, i) => (
          <Rows key={i} links={c} />
        ))}
      </div>
    </section>
  );
}

/** Franja de accesos (Catálogos, Entrada): nombre a la izquierda y botones. */
export function FlowBand({ icon, title, links }: { icon: React.ReactNode; title: string; links: FlowLink[] }) {
  return (
    <section className="flex flex-col gap-3 rounded-[20px] bg-(--surface-canvas) p-3 sm:flex-row sm:items-center sm:gap-4">
      <Title icon={icon} title={title} className="shrink-0 sm:w-36" />
      <div className={cn("grid flex-1 grid-cols-2 gap-1.5", links.length >= 6 ? "sm:grid-cols-3 xl:grid-cols-6" : "sm:[grid-template-columns:repeat(var(--n),minmax(0,1fr))]")} style={links.length < 6 ? ({ "--n": links.length, maxWidth: `${links.length * 210}px` } as React.CSSProperties) : undefined}>
        {links.map((l) =>
          l.href ? (
            <Link key={l.label} href={l.href} className="flex min-h-10 items-center justify-center rounded-xl bg-white px-2 py-2 text-center text-table leading-tight text-(--ink) shadow-[inset_0_0_0_1px_var(--border-card)] transition-colors hover:shadow-[inset_0_0_0_1px_var(--ink)]">
              {l.label}
            </Link>
          ) : (
            <span key={l.label} aria-disabled className="flex min-h-10 items-center justify-center rounded-xl px-2 py-2 text-center text-table leading-tight text-(--ink-muted)/60 outline-1 outline-dashed -outline-offset-1 outline-(--maya-warm-gray-1)">
              {l.label}
            </span>
          ),
        )}
      </div>
    </section>
  );
}

/** Flecha entre áreas (en celular apunta hacia abajo). */
export function FlowArrow() {
  return (
    <div aria-hidden className="flex items-center justify-center py-1 text-(--maya-warm-gray-1) lg:px-1 lg:py-0">
      <svg viewBox="0 0 40 14" className="h-3.5 w-9 rotate-90 lg:rotate-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M1 7h36M31 1l6 6-6 6" />
      </svg>
    </div>
  );
}

/** Líneas punteadas que unen una franja con las tarjetas (en celular, solo el espacio). `at`: columnas 0, 1 y 2. */
export function FlowTicks({ at }: { at: number[] }) {
  return (
    <div aria-hidden className="h-4 grid-cols-[1fr_44px_1.08fr_44px_1fr] lg:grid lg:h-6">
      {[0, 1, 2].map((i) => (
        <span key={i} className={cn("ml-[50%] hidden lg:block", at.includes(i) && "border-l-[1.5px] border-dashed border-(--maya-warm-gray-1)")} style={{ gridColumn: i * 2 + 1 }} />
      ))}
    </div>
  );
}

/** Las tres áreas del flujo con flechas entre ellas. */
export function FlowStage({ children }: { children: [React.ReactNode, React.ReactNode, React.ReactNode] }) {
  return (
    <div className="grid items-stretch lg:grid-cols-[1fr_44px_1.08fr_44px_1fr]">
      {children[0]}
      <FlowArrow />
      {children[1]}
      <FlowArrow />
      {children[2]}
    </div>
  );
}

/** Marco del mapa: contenido principal y una columna a la derecha (Reportes, Gerencia). */
export function FlowMap({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="maya-stagger grid gap-5 xl:grid-cols-[minmax(0,1fr)_210px]">
      <div className="min-w-0">{children}</div>
      {aside}
    </div>
  );
}
