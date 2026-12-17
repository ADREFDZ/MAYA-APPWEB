"use client";

import { useState } from "react";
import { Icon, type AnyIcon } from "@/components/layout/icons";
import { cn } from "./cn";
import { EmptyLine, TONE_BG, type BlockTone } from "./blocks";

export type TimelineItem = {
  key: string;
  icon: AnyIcon;
  tone?: BlockTone;
  title: React.ReactNode;
  sub?: React.ReactNode;
  /** Fecha ya formateada. */
  when: string;
  /** Botón pequeño a la derecha (p. ej. «Anular»). */
  action?: React.ReactNode;
  /** Tachado en gris (anulado, cancelado). */
  struck?: boolean;
};

/**
 * Actividad de un documento: lo que pasó, lo más reciente arriba. Muestra los primeros `limit` y «Ver todo».
 * Pedido, remisión y OC usan la misma lista.
 */
export function Timeline({ items, limit = 6, moreLabel, lessLabel, empty }: { items: TimelineItem[]; limit?: number; moreLabel: string; lessLabel: string; empty?: string }) {
  const [all, setAll] = useState(false);
  if (!items.length) return empty ? <EmptyLine>{empty}</EmptyLine> : null;
  const shown = all ? items : items.slice(0, limit);
  return (
    <div>
      <ol className="divide-y divide-(--border-card)">
        {shown.map((it) => (
          <li key={it.key} className="flex gap-3 py-3 first:pt-1">
            <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-[10px]", TONE_BG[it.tone ?? "neutral"])}>
              <Icon name={it.icon} className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn("text-table font-medium text-(--ink)", it.struck && "text-(--ink-muted) line-through")}>{it.title}</p>
              {it.sub && <p className="mt-0.5 whitespace-pre-line text-xs text-(--ink-muted)">{it.sub}</p>}
              <p className="mt-0.5 text-xs tabular-nums text-(--ink-muted)/80">{it.when}</p>
              {it.action && <div className="mt-1.5">{it.action}</div>}
            </div>
          </li>
        ))}
      </ol>
      {items.length > limit && (
        <button type="button" onClick={() => setAll((x) => !x)} className="mt-1 text-xs font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)">
          {all ? lessLabel : moreLabel}
        </button>
      )}
    </div>
  );
}

