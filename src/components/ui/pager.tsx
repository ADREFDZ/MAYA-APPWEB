"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "./button";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";

/**
 * Paginación de una lista (50 por página, como SPS). `resetKey` cambia cuando cambian la búsqueda, los filtros o la
 * pestaña: entonces regresa a la primera página. Poner `ref={top}` en el contenedor de la lista para que «Anterior» y
 * «Siguiente» suban al inicio.
 */
export function usePager<T>(rows: T[], resetKey: string, size = 50) {
  const [page, setPage] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => setPage(0), [resetKey]);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages - 1);
  const goPage = (n: number) => {
    setPage(n);
    top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  return {
    top,
    shown: rows.slice(current * size, current * size + size),
    footer: { current, pages, size, total: rows.length, goPage },
  };
}

/** Pie de la lista: «1 – 50 de 248», algo más a la derecha (sumas, notas) y Anterior / Siguiente si hay más páginas. */
export function PagerFooter({ current, pages, size, total, goPage, children }: ReturnType<typeof usePager>["footer"] & { children?: React.ReactNode }) {
  const tr = useTr(UI);
  return (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-2 print:hidden">
      <span className="tabular-nums">{tr("{from} – {to} de {n}", { from: total ? current * size + 1 : 0, to: Math.min((current + 1) * size, total), n: total })}</span>
      {children}
      {pages > 1 && (
        <span className="ml-auto flex items-center gap-2">
          <Button variant="secondary" size="sm" disabled={current === 0} onClick={() => goPage(current - 1)}>{tr("Anterior")}</Button>
          <Button variant="secondary" size="sm" disabled={current >= pages - 1} onClick={() => goPage(current + 1)}>{tr("Siguiente")}</Button>
        </span>
      )}
    </span>
  );
}
