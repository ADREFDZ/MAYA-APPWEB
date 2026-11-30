"use client";

import { Card, cn } from "@/components/ui";
import type { LiveMetrics } from "./types";

const usd = (n: number) => `US$${n.toFixed(2)}`;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

function Kpi({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: "warning" | "danger" }) {
  return (
    <Card className="p-4">
      <p className="text-xs text-(--ink-muted)">{label}</p>
      <p className={cn("mt-1 text-xl font-medium tabular-nums text-(--ink)", tone === "warning" && "text-warning", tone === "danger" && "text-danger")}>{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-(--ink-muted)">{hint}</p>}
    </Card>
  );
}

/** Cómo le va al asistente en WhatsApp (últimos 30 días, solo conversaciones reales). */
export function MetricsPanel({ m, budget }: { m: LiveMetrics; budget: number }) {
  const resolved = m.prospects + m.suppliers + m.advisors;
  const maxDay = Math.max(0.01, ...m.daily.map((d) => d.cost));
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Conversaciones atendidas" value={m.conversations} hint={`${m.replies} respuestas`} />
        <Kpi label="Resueltas solo" value={pct(resolved, m.conversations)} hint={`${m.prospects} prospectos · ${m.suppliers} proveedores · ${m.advisors} a su asesor`} />
        <Kpi label="Pasadas a ti" value={m.handoffs} hint={pct(m.handoffs, m.conversations) + " de las conversaciones"} />
        <Kpi label="Tiempo de respuesta" value={m.avgLatencyMs ? `${(m.avgLatencyMs / 1000).toFixed(1)} s` : "—"} hint="Promedio de la IA (sin contar la espera de ráfagas)" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Gasto de hoy" value={usd(m.costToday)} hint={`Tope ${usd(budget)}`} tone={m.costToday >= budget ? "danger" : m.costToday >= budget * 0.8 ? "warning" : undefined} />
        <Kpi label="Gasto en 30 días" value={usd(m.costMonth)} hint={m.conversations ? `${usd(m.costMonth / m.conversations)} por conversación` : "Estimado con el precio configurado"} />
        <Kpi label="Llegaron por anuncio" value={m.fromAds} hint={m.fromAds ? `${m.fromAdsRegistered} registradas (${pct(m.fromAdsRegistered, m.fromAds)})` : "Click-to-WhatsApp de Meta"} />
        <Kpi label="Seguridad" value={m.manipulation + m.blocked} hint={`${m.manipulation} intentos de manipulación · ${m.blocked} respuestas bloqueadas · ${m.aiOff} IA apagada`} tone={m.aiOff ? "warning" : undefined} />
      </div>
      {m.errors > 0 && <p className="text-xs text-danger">{m.errors} veces Claude no respondió; en esos casos contestó el menú.</p>}

      <Card className="p-5">
        <p className="text-sm font-medium text-(--ink)">Gasto por día</p>
        {m.daily.some((d) => d.replies) ? (
          <div className="mt-4 flex h-32 items-end gap-1" role="img" aria-label="Gasto diario de los últimos 30 días">
            {m.daily.map((d) => (
              <div key={d.day} className="group relative flex-1">
                <div className="w-full rounded-t bg-(--maya-neutral-black)/70 transition-colors group-hover:bg-(--maya-neutral-black)" style={{ height: `${Math.max(2, (d.cost / maxDay) * 120)}px` }} />
                <span className="pointer-events-none absolute -top-8 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-(--maya-neutral-black) px-2 py-1 text-[11px] text-white group-hover:block">
                  {d.day.slice(5)} · {usd(d.cost)} · {d.replies} resp.
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs text-(--ink-muted)">Todavía no hay conversaciones reales con el asistente.</p>
        )}
      </Card>
    </div>
  );
}
