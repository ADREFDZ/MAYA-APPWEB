"use client";

import { Skeleton } from "./display";
import { cn } from "./cn";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";

/**
 * Esqueletos de carga por tipo de pantalla (ADR-092). Cada `loading.tsx` usa uno: aparece al instante al
 * navegar con la misma forma que tendrá la pantalla, para que nada «brinque» al llegar los datos.
 */
export type SkeletonKind = "home" | "list" | "board" | "document" | "form" | "map" | "tiles" | "inbox" | "calendar" | "dashboard";

const card = "rounded-(--radius-card) border border-(--border-card) bg-white";

function Header({ actions = false, sub = true }: { actions?: boolean; sub?: boolean }) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div className="space-y-2">
        <Skeleton className="h-8 w-60" />
        {sub && <Skeleton className="h-3.5 w-80 max-w-full" delay={60} />}
      </div>
      {actions && <Skeleton className="h-9 w-32 rounded-full" delay={90} />}
    </div>
  );
}

function Rows({ rows, cols, delay = 0 }: { rows: number; cols: number; delay?: number }) {
  return (
    <div className="divide-y divide-(--border-card)">
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-4 px-4 py-3.5">
          <Skeleton className="h-4 w-40 shrink-0" delay={delay + r * 70} />
          {Array.from({ length: cols }, (__, c) => (
            <Skeleton key={c} className="h-3.5 flex-1" delay={delay + r * 70 + c * 30} />
          ))}
        </div>
      ))}
    </div>
  );
}

function Table({ rows = 8, cols = 5, delay = 0 }: { rows?: number; cols?: number; delay?: number }) {
  return (
    <div className={cn(card, "overflow-hidden")}>
      <div className="flex gap-4 border-b border-(--border-card) bg-(--surface-canvas)/60 px-4 py-3">
        <Skeleton className="h-3 w-24" delay={delay} />
        {Array.from({ length: cols }, (_, c) => <Skeleton key={c} className="h-3 flex-1" delay={delay + c * 30} />)}
      </div>
      <Rows rows={rows} cols={cols} delay={delay + 60} />
    </div>
  );
}

function Tiles({ n, className, h = "h-28", delay = 0 }: { n: number; className: string; h?: string; delay?: number }) {
  return (
    <div className={cn("grid gap-4", className)}>
      {Array.from({ length: n }, (_, i) => <Skeleton key={i} className={cn(h, "rounded-(--radius-card)")} delay={delay + i * 60} />)}
    </div>
  );
}

function MapCard({ rows, featured, delay }: { rows: number; featured?: boolean; delay: number }) {
  return (
    <div className={cn("rounded-[22px] bg-white p-4", featured ? "border-[1.5px] border-(--ink)/20" : "border border-(--border-card)")}>
      {featured && <Skeleton className="mx-auto mb-3 h-4 w-24" delay={delay} />}
      <div className="mb-3 flex items-center gap-2.5">
        <Skeleton className="size-8 rounded-[11px]" delay={delay} />
        <Skeleton className="h-4 w-24" delay={delay + 40} />
      </div>
      <div className="divide-y divide-(--border-card)">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="py-3">
            <Skeleton className="h-3.5 w-3/4" delay={delay + 80 + i * 50} />
          </div>
        ))}
      </div>
    </div>
  );
}

function Body({ kind, rows, cols }: { kind: SkeletonKind; rows?: number; cols?: number }) {
  switch (kind) {
    case "home":
      return (
        <>
          <div className="space-y-2">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-9 w-56" delay={60} />
            <Skeleton className="h-3.5 w-72" delay={100} />
          </div>
          <Tiles n={4} className="sm:grid-cols-2 xl:grid-cols-4" delay={120} />
          <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
            <Skeleton className="h-72 rounded-(--radius-card)" delay={260} />
            <Skeleton className="h-72 rounded-(--radius-card)" delay={320} />
          </div>
        </>
      );
    case "dashboard":
      return (
        <>
          <Header sub={false} />
          <Tiles n={8} className="grid-cols-2 lg:grid-cols-4" delay={80} />
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-80 rounded-(--radius-card)" delay={300} />
            <Skeleton className="h-80 rounded-(--radius-card)" delay={360} />
          </div>
        </>
      );
    case "list":
      return (
        <>
          <Header actions />
          <Skeleton className="h-9 w-96 max-w-full rounded-full" delay={80} />
          <Skeleton className="h-10 w-full rounded-xl" delay={120} />
          <Table rows={rows ?? 8} cols={cols ?? 6} delay={160} />
        </>
      );
    case "board":
      return (
        <>
          <Header actions />
          <div className="flex gap-2">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-8 w-28 rounded-full" delay={80 + i * 40} />)}
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-9 w-36 rounded-full" delay={140} />
            <Skeleton className="h-9 w-24 rounded-full" delay={170} />
            <Skeleton className="h-9 w-24 rounded-full" delay={200} />
          </div>
          <Table rows={rows ?? 7} cols={cols ?? 5} delay={240} />
        </>
      );
    case "document":
      return (
        <>
          <Header actions />
          <div className="grid grid-cols-6 gap-1">
            {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-2.5 rounded-[3px]" delay={80 + i * 40} />)}
          </div>
          <Tiles n={4} className="sm:grid-cols-2 lg:grid-cols-4" h="h-20" delay={180} />
          <Table rows={rows ?? 5} cols={cols ?? 5} delay={320} />
        </>
      );
    case "form":
      return (
        <>
          <Header />
          <div className={cn(card, "space-y-5 p-5")}>
            {Array.from({ length: rows ?? 4 }, (_, r) => (
              <div key={r} className="grid gap-4 sm:grid-cols-2">
                {[0, 1].map((c) => (
                  <div key={c} className="space-y-2">
                    <Skeleton className="h-3 w-24" delay={100 + r * 70 + c * 30} />
                    <Skeleton className="h-11 w-full rounded-xl" delay={120 + r * 70 + c * 30} />
                  </div>
                ))}
              </div>
            ))}
            <div className="flex justify-end">
              <Skeleton className="h-10 w-32 rounded-full" delay={420} />
            </div>
          </div>
        </>
      );
    case "map":
      return (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_210px]">
          <div className="space-y-6">
            <Skeleton className="h-16 rounded-[20px]" />
            <div className="grid gap-11 lg:grid-cols-[1fr_1.08fr_1fr]">
              <MapCard rows={rows ?? 5} delay={80} />
              <MapCard rows={rows ?? 5} featured delay={140} />
              <MapCard rows={rows ?? 5} delay={200} />
            </div>
          </div>
          <Skeleton className="hidden h-72 rounded-[22px] xl:block" delay={260} />
        </div>
      );
    case "tiles":
      return (
        <>
          <Header sub={false} />
          <Tiles n={rows ?? 8} className="sm:grid-cols-2 xl:grid-cols-4" h="h-40" delay={80} />
        </>
      );
    case "inbox":
      return (
        <div className="grid h-[calc(100dvh-9rem)] min-h-[520px] gap-4 lg:grid-cols-[320px_1fr] xl:grid-cols-[320px_1fr_280px]">
          <div className={cn(card, "p-4")}>
            <Skeleton className="mb-4 h-10 w-full rounded-full" />
            <Rows rows={7} cols={0} delay={60} />
          </div>
          <div className={cn(card, "hidden p-4 lg:block")}>
            <Skeleton className="h-12 w-1/2 rounded-full" delay={100} />
          </div>
          <div className={cn(card, "hidden p-4 xl:block")}>
            <Rows rows={4} cols={0} delay={140} />
          </div>
        </div>
      );
    case "calendar":
      return (
        <>
          <Header sub={false} />
          <Tiles n={4} className="grid-cols-2 md:grid-cols-4" h="h-24" delay={80} />
          <Skeleton className="h-96 rounded-(--radius-card)" delay={300} />
        </>
      );
  }
}

/** Esqueleto de una pantalla completa. `rows`/`cols`: para parecerse más a la tabla o al formulario real. */
export function PageSkeleton({ kind, rows, cols }: { kind: SkeletonKind; rows?: number; cols?: number }) {
  const tr = useTr(UI);
  return (
    <div role="status" aria-busy="true" aria-label={tr("Cargando")} className="space-y-5">
      <Body kind={kind} rows={rows} cols={cols} />
    </div>
  );
}
