"use client";

import { useRef } from "react";
import { useRouter } from "next/navigation";
import { useRealtime } from "@/lib/realtime";

/**
 * Para pantallas de resumen (Inicio, Seguimiento): cuando cambia algo en los canales indicados,
 * vuelve a pedir SOLO los datos de la página (sin recargar el navegador ni perder el scroll).
 * Agrupa ráfagas de cambios en una sola actualización.
 */
export function LiveRefresh({ topics, delay = 1500 }: { topics: string[]; delay?: number }) {
  const router = useRouter();
  const timer = useRef<number | undefined>(undefined);
  const refresh = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => router.refresh(), delay);
  };
  useRealtime(topics, refresh, { onResync: refresh });
  return null;
}
