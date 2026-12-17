"use client";

import { useCallback, useState } from "react";
import { SegmentedControl } from "./segmented";
import { setUrlParams } from "@/lib/url-params";

/**
 * Vista de una lista (ADR-089): «Todos», «Abiertos», «Míos»… Cada vista filtra en pantalla y deja sus
 * parámetros en la dirección (se puede compartir o recargar) sin volver a pedir datos al servidor.
 */
export type ListView<T extends string, R> = { value: T; label: string; params?: Record<string, string>; test?: (row: R) => boolean };

/** Vista inicial a partir de los parámetros de la dirección (la primera cuyos parámetros coinciden todos). */
export function viewFromParams<T extends string, R>(views: ListView<T, R>[], params: Record<string, string | undefined | null>): T {
  const withParams = views.filter((v) => v.params && Object.keys(v.params).length);
  const hit = withParams.find((v) => Object.entries(v.params!).every(([k, val]) => params[k] === val));
  return (hit ?? views[0]).value;
}

/** Estado de la vista + filas que pasan el filtro y cuántas hay en cada vista. */
export function useListView<T extends string, R>(views: ListView<T, R>[], initial: T, rows: R[]) {
  const [view, setView] = useState<T>(initial);
  const current = views.find((v) => v.value === view) ?? views[0];
  const counts = Object.fromEntries(views.map((v) => [v.value, v.test ? rows.filter(v.test).length : rows.length])) as Record<T, number>;
  // Estable mientras no cambie la vista (las pruebas de cada vista solo dependen de datos fijos de la pantalla).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const inView = useCallback((r: R) => (current.test ? current.test(r) : true), [view]);
  const change = (v: T) => {
    setView(v);
    const next = views.find((x) => x.value === v);
    const keys = new Set(views.flatMap((x) => Object.keys(x.params ?? {})));
    setUrlParams(Object.fromEntries([...keys].map((k) => [k, next?.params?.[k] ?? null])));
  };
  return { view, setView: change, counts, inView };
}

/** Las pestañas de vistas de una lista, con su conteo. */
export function ViewTabs<T extends string, R>({ views, value, onChange, counts, label, className }: { views: ListView<T, R>[]; value: T; onChange: (v: T) => void; counts: Record<T, number>; label: string; className?: string }) {
  return (
    <SegmentedControl<T>
      label={label}
      value={value}
      onChange={onChange}
      className={className}
      options={views.map((v) => ({ value: v.value, label: v.label, count: counts[v.value] }))}
    />
  );
}
