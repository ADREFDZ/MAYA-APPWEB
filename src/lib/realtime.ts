"use client";

import { useEffect, useRef } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createBrowserClient } from "@/lib/supabase/browser";

/**
 * Tiempo real de MAYA (regla del proyecto: toda pantalla con datos compartidos se actualiza sola).
 *
 * La base de datos envía cada cambio, fila por fila, a canales PRIVADOS («Broadcast desde la base de datos»).
 * Quién puede escuchar cada canal lo deciden las políticas de `realtime.messages` con los mismos permisos que
 * las tablas, así que nadie recibe datos que no podría ver. La pantalla aplica solo la fila que cambió:
 * no se recarga la página ni se pierden filtros, scroll o lo que se está escribiendo.
 *
 * Si la conexión se cae (internet, computadora dormida, pestaña oculta mucho tiempo), al volver se llama
 * `onResync` para ponerse al día con una sola recarga de datos.
 */
export type RowOp = "INSERT" | "UPDATE" | "DELETE";
export type RowChange<T> = { op: RowOp; table: string; record: T | null; old: T | null };

let shared: ReturnType<typeof createBrowserClient> | null = null;
/** Un solo cliente (una sola conexión WebSocket) para toda la app. */
export function realtimeClient() {
  return (shared ??= createBrowserClient());
}

export function useRealtime<T = Record<string, unknown>>(
  topics: string[],
  onChange: (change: RowChange<T>) => void,
  options: { onResync?: () => void; enabled?: boolean } = {},
) {
  const handler = useRef(onChange);
  const resync = useRef(options.onResync);
  useEffect(() => {
    handler.current = onChange;
    resync.current = options.onResync;
  });

  const key = topics.join("|");
  const enabled = options.enabled !== false && topics.length > 0;

  useEffect(() => {
    if (!enabled) return;
    const supabase = realtimeClient();
    const channels: RealtimeChannel[] = [];
    let cancelled = false;
    let dropped = false;

    (async () => {
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      await supabase.realtime.setAuth(data.session?.access_token ?? null);
      for (const topic of key.split("|")) {
        const channel = supabase
          .channel(topic, { config: { private: true } })
          .on("broadcast", { event: "*" }, (message) => {
            const p = message.payload as { operation?: RowOp; table?: string; record?: T | null; old_record?: T | null };
            if (!p?.operation) return;
            handler.current({ op: p.operation, table: p.table ?? "", record: p.record ?? null, old: p.old_record ?? null });
          })
          .subscribe((status) => {
            if (status === "SUBSCRIBED") {
              if (dropped) {
                dropped = false;
                resync.current?.();
              }
            } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
              dropped = true;
            }
          });
        channels.push(channel);
      }
    })();

    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 60_000) resync.current?.();
    };
    const onOnline = () => resync.current?.();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);

    return () => {
      cancelled = true;
      for (const c of channels) void supabase.removeChannel(c);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [key, enabled]);
}

/** Canales del CRM según lo que puede ver cada persona. */
export function crmTopics(kind: "lead" | "deal", userId: string, seesTeam: boolean): string[] {
  return seesTeam ? [`crm:${kind}:all`] : [`crm:${kind}:owner:${userId}`];
}
