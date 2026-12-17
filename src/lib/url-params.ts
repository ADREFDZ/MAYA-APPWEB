/** Cambia parámetros de la dirección sin recargar ni volver a pedir datos (filtros y vistas de una pantalla). */
export function setUrlParams(values: Record<string, string | null | undefined>) {
  const url = new URL(window.location.href);
  for (const [k, v] of Object.entries(values)) {
    if (v) url.searchParams.set(k, v);
    else url.searchParams.delete(k);
  }
  window.history.replaceState(null, "", url.pathname + url.search);
}

export const setUrlParam = (key: string, value: string | null) => setUrlParams({ [key]: value });
