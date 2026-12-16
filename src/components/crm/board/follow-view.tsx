"use client";

import { useEffect, useMemo } from "react";
import { EmptyState, cn } from "@/components/ui";
import type { CrmKind } from "@/lib/crm/config";
import { followBucket, leadTitle, type FollowBucket } from "@/lib/crm/display";
import { useTr } from "@/lib/i18n/client";
import { CRM_BOARD } from "@/lib/i18n/phrases/crm-board";
import type { Row } from "./cells";

const ORDER: { key: FollowBucket; label: "Vencidos" | "Para hoy" | "Esta semana" | "Después" | "Sin fecha" }[] = [
  { key: "vencido", label: "Vencidos" },
  { key: "hoy", label: "Para hoy" },
  { key: "semana", label: "Esta semana" },
  { key: "despues", label: "Después" },
  { key: "sin_fecha", label: "Sin fecha" },
];

function dueText(tr: ReturnType<typeof useTr<typeof CRM_BOARD>>, bucket: FollowBucket, date: string, today: string) {
  if (bucket === "sin_fecha") return tr("Sin fecha");
  if (bucket === "hoy") return tr("Hoy");
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  return bucket === "vencido" ? tr("Vencido · {n} d", { n: -days }) : tr("En {n} d", { n: days });
}

/**
 * Vista «Seguimiento» (ADR-085): lista ordenada por urgencia a la izquierda y la ficha a la derecha. El vendedor
 * escribe, anota o agenda sin abrir paneles y pasa al siguiente. En celular la ficha ocupa la pantalla.
 */
export function FollowView({
  kind,
  rows,
  today,
  openId,
  onOpen,
  renderDetail,
}: {
  kind: CrmKind;
  rows: Row[];
  today: string;
  openId: string | null;
  onOpen: (id: string | null) => void;
  renderDetail: (row: Row) => React.ReactNode;
}) {
  const tr = useTr(CRM_BOARD);
  const groups = useMemo(() => {
    const withBucket = rows.map((r) => ({ r, b: followBucket(r.next_follow_up, today), d: String(r.next_follow_up ?? "").slice(0, 10) }));
    return ORDER.map((g) => ({
      ...g,
      items: withBucket.filter((x) => x.b === g.key).sort((a, b) => a.d.localeCompare(b.d) || String(a.r.name).localeCompare(String(b.r.name))),
    })).filter((g) => g.items.length > 0);
  }, [rows, today]);
  const ordered = groups.flatMap((g) => g.items.map((x) => x.r));
  const current = ordered.find((r) => r.id === openId) ?? null;

  // En escritorio se abre sola la primera (lo más urgente); en celular se elige de la lista.
  useEffect(() => {
    if (current || ordered.length === 0) return;
    if (window.matchMedia("(min-width: 1024px)").matches) onOpen(ordered[0].id);
  }, [current, ordered, onOpen]);

  // ↑ ↓ (o J / K) cambian de registro cuando el foco no está escribiendo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input,textarea,select,[contenteditable=true],[role=dialog]")) return;
      const down = e.key === "ArrowDown" || e.key === "j";
      const up = e.key === "ArrowUp" || e.key === "k";
      if (!down && !up) return;
      const i = ordered.findIndex((r) => r.id === openId);
      const next = ordered[Math.min(ordered.length - 1, Math.max(0, i + (down ? 1 : -1)))];
      if (next) {
        e.preventDefault();
        onOpen(next.id);
        document.querySelector(`[data-follow="${next.id}"]`)?.scrollIntoView({ block: "nearest" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ordered, openId, onOpen]);

  if (rows.length === 0) {
    return <EmptyState title={tr("Nada pendiente")} description={tr("No hay {noun}s abiertos con estos filtros.", { noun: kind })} />;
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <nav aria-label={tr("Lista de seguimiento")} className={cn("maya-scroll-quiet rounded-(--radius-card) bg-(--surface-canvas) p-2 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-240px)] lg:overflow-y-auto", current && "hidden lg:block")}>
        {groups.map((g) => (
          <div key={g.key} className="pb-1">
            <p className="px-2.5 pb-1.5 pt-2.5 text-xs text-(--ink-muted)">
              {tr(g.label)} · <span className="tabular-nums">{g.items.length}</span>
            </p>
            <ul className="space-y-0.5">
              {g.items.map(({ r, b, d }) => {
                const on = r.id === openId;
                const { title, sub } = kind === "lead" ? leadTitle(r) : { title: String(r.name ?? "—"), sub: [r.contact_name, r.location].map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean).join(" · ") };
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      data-follow={r.id}
                      aria-current={on ? "true" : undefined}
                      onClick={() => onOpen(r.id)}
                      className={cn("flex w-full flex-col gap-0.5 rounded-[14px] px-3 py-2.5 text-left transition-colors", on ? "bg-white shadow-(--shadow-card)" : "hover:bg-white/70")}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-table font-medium text-(--ink)">{title}</span>
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums",
                            b === "vencido" ? "bg-danger/10 text-danger" : b === "hoy" ? "bg-warning/15 text-warning" : "bg-(--surface-subtle) text-(--ink-muted)",
                          )}
                        >
                          {dueText(tr, b, d, today)}
                        </span>
                      </span>
                      {sub && <span className="truncate text-xs text-(--ink-muted)">{sub}</span>}
                      {typeof r.comments === "string" && r.comments.trim() && <span className="line-clamp-1 text-xs text-(--ink-muted)">{r.comments.trim()}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className={cn("min-w-0", !current && "hidden lg:block")}>
        {current ? (
          <div className="space-y-2">
            <button type="button" onClick={() => onOpen(null)} className="inline-flex items-center gap-1 text-table font-medium text-(--ink) lg:hidden">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className="size-4" aria-hidden><path d="M15 6l-6 6 6 6" /></svg>
              {tr("Lista de seguimiento")}
            </button>
            {renderDetail(current)}
          </div>
        ) : (
          <EmptyState title={tr("Elige un registro")} description={tr("Con ↑ ↓ pasas al siguiente.")} />
        )}
      </div>
    </div>
  );
}
