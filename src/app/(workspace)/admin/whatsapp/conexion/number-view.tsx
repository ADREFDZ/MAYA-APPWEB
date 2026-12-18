"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, cn, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { checkChannel } from "./actions";
import { useLocale, useTr } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";
import { shortTime } from "@/lib/whatsapp/inbox";

/**
 * WhatsApp → Configuración → Número y conexión (ADR-123, parte 3 adelantada).
 * El número real va por la Cloud API (sin coexistencia, ADR-122): aquí solo se ve si funciona.
 * La revisión en vivo pregunta a Meta con el token del bot (Edge Function `whatsapp-conexion`, acción status).
 */
export type NumberChannel = {
  id: string;
  name: string;
  external_id: string;
  is_test: boolean;
  is_active: boolean;
  connection_status: "connected" | "disconnected";
  display_phone: string | null;
  verified_name: string | null;
  last_error: string | null;
  last_in: string | null;
  last_out: string | null;
};
type Live = { state: "idle" | "loading" | "ok" | "error"; quality?: string | null; nameStatus?: string | null; error?: string | null };

const QUALITY: Record<string, { es: string; en: string; ok: boolean }> = {
  GREEN: { es: "Alta", en: "High", ok: true },
  YELLOW: { es: "Media", en: "Medium", ok: false },
  RED: { es: "Baja", en: "Low", ok: false },
};
const LABEL = "text-xs uppercase tracking-[0.1em] text-ink-muted";

export function NumberView({ initial }: { initial: NumberChannel[] }) {
  const tr = useTr(WHATSAPP);
  const locale = useLocale();
  const toast = useToast();
  const [rows, setRows] = useState(initial);
  const [live, setLive] = useState<Record<string, Live>>({});

  useRealtime<NumberChannel>(["whatsapp:channels:all"], (c) => {
    setRows((prev) => {
      if (c.op === "DELETE") return prev.filter((r) => r.id !== c.old?.id);
      const rec = c.record;
      if (!rec) return prev;
      return prev.some((r) => r.id === rec.id) ? prev.map((r) => (r.id === rec.id ? { ...r, ...rec, last_in: r.last_in, last_out: r.last_out } : r)) : prev;
    });
  });

  const check = useCallback(
    async (id: string, manual = false) => {
      setLive((l) => ({ ...l, [id]: { state: "loading" } }));
      const res = await checkChannel(id);
      if (!res.ok || !res.data.ok) {
        const error = !res.ok ? res.error : res.data.error ?? tr("Meta no respondió.");
        setLive((l) => ({ ...l, [id]: { state: "error", error } }));
        if (manual) toast.error(error);
        return;
      }
      const m = (res.data.meta ?? {}) as { quality_rating?: string; name_status?: string };
      setLive((l) => ({ ...l, [id]: { state: "ok", quality: m.quality_rating ?? null, nameStatus: m.name_status ?? null } }));
      if (manual) toast.ok(tr("Meta responde bien con el token del bot."));
    },
    [toast, tr],
  );

  const real = rows.filter((r) => !r.is_test);
  const test = rows.filter((r) => r.is_test);

  // Al abrir, revisa el número real una vez.
  useEffect(() => {
    for (const r of real) void check(r.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        {real.length === 0 && (
          <div className="rounded-(--radius-card) border border-(--border-card) bg-white p-6 text-sm text-ink-muted">
            {tr("Aún no hay un número real dado de alta. Se agrega en Meta y después se registra su canal en la base.")}
          </div>
        )}
        {real.map((r) => (
          <RealCard key={r.id} row={r} live={live[r.id] ?? { state: "idle" }} onCheck={() => check(r.id, true)} locale={locale} />
        ))}
      </div>

      <div className="space-y-4">
        <div className="rounded-(--radius-card) border border-(--border-card) bg-white p-6 text-sm">
          <p className={LABEL}>{tr("Para recordar")}</p>
          <ul className="mt-3 space-y-2 text-ink">
            <li>{tr("El número ya no funciona en la app del celular: todo se contesta desde la Bandeja.")}</li>
            <li>{tr("Pasadas 24 h desde el último mensaje del cliente, solo se le puede escribir con una plantilla aprobada.")}</li>
            <li>{tr("Las plantillas las cobra Meta; sin método de pago no le llegan al cliente.")}</li>
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href="https://business.facebook.com/wa/manage/home/" target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center rounded-lg border border-(--border-card) px-3 text-xs text-ink hover:bg-(--surface-subtle)">
              {tr("Abrir WhatsApp Manager")} ↗
            </a>
            <a href="https://business.facebook.com/billing_hub/" target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center rounded-lg border border-(--border-card) px-3 text-xs text-ink hover:bg-(--surface-subtle)">
              {tr("Método de pago en Meta")} ↗
            </a>
          </div>
        </div>
        {test.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-3 rounded-(--radius-card) border border-(--border-card) bg-white px-6 py-4 text-sm">
            <div className="min-w-0">
              <p className="text-ink">{tr("Número de prueba de Meta")}</p>
              <p className="truncate text-xs text-ink-muted">{(r.display_phone ?? r.name) + " · " + tr("solo para probar")}</p>
            </div>
            <span className="shrink-0 rounded-full bg-(--surface-subtle) px-2.5 py-0.5 text-xs text-ink">{r.is_active ? tr("Activo") : tr("Apagado")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function RealCard({ row, live, onCheck, locale }: { row: NumberChannel; live: Live; onCheck: () => void; locale: "es" | "en" }) {
  const tr = useTr(WHATSAPP);
  const connected = row.is_active && row.connection_status === "connected";
  const q = live.quality ? QUALITY[live.quality] : null;
  const checks: { ok: boolean | null; label: string; value: string }[] = [
    {
      ok: row.verified_name ? live.nameStatus ? live.nameStatus === "APPROVED" : true : false,
      label: tr("Nombre visible"),
      value: row.verified_name ? (live.nameStatus && live.nameStatus !== "APPROVED" ? `${row.verified_name} · ${tr("en revisión")}` : row.verified_name) : tr("Sin nombre"),
    },
    { ok: row.last_in ? true : null, label: tr("Llegan los mensajes de clientes"), value: row.last_in ? tr("Último: {when}", { when: shortTime(row.last_in, undefined, locale) }) : tr("Aún no llega ninguno") },
    { ok: row.last_out ? true : null, label: tr("Se pueden enviar mensajes"), value: row.last_out ? tr("Último envío: {when}", { when: shortTime(row.last_out, undefined, locale) }) : tr("Aún no se envía ninguno") },
    {
      ok: live.state === "ok" ? (q ? q.ok : null) : live.state === "error" ? false : null,
      label: tr("Calidad del número"),
      value: live.state === "loading" ? tr("Revisando…") : live.state === "error" ? tr("No se pudo revisar") : q ? (locale === "en" ? q.en : q.es) : "—",
    },
  ];
  return (
    <div className="rounded-(--radius-card) border border-(--border-card) bg-white p-6 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={LABEL}>{tr("Número de MAYA")}</p>
          <p className="mt-1.5 text-2xl font-light tracking-tight text-ink tabular-nums">{row.display_phone ?? row.name}</p>
          <p className="text-ink-muted">{(row.verified_name ?? row.name) + " · Cloud API"}</p>
        </div>
        <span className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs", connected ? "bg-(--maya-status-ok)/10 text-(--maya-status-ok)" : "bg-(--maya-status-danger)/10 text-(--maya-status-danger)")}>
          <span className={cn("size-1.5 rounded-full", connected ? "bg-(--maya-status-ok)" : "bg-(--maya-status-danger)")} aria-hidden />
          {connected ? tr("Conectado") : tr("Desconectado")}
        </span>
      </div>
      <ul className="mt-5">
        {checks.map((c) => (
          <li key={c.label} className="flex items-center gap-3 border-t border-(--border-card) py-3">
            <span
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full text-[11px] !text-white",
                c.ok === true ? "bg-(--maya-status-ok)" : c.ok === false ? "bg-(--maya-status-warning)" : "bg-(--maya-warm-gray-1)",
              )}
              aria-hidden
            >
              {c.ok === true ? "✓" : c.ok === false ? "!" : "·"}
            </span>
            <span className="flex-1 text-ink">{c.label}</span>
            <span className={cn("text-right text-xs", c.ok === false ? "text-(--maya-status-warning)" : "text-ink-muted")}>{c.value}</span>
          </li>
        ))}
      </ul>
      {(live.state === "error" && live.error) || row.last_error ? (
        <p className="mt-2 text-xs text-(--maya-status-danger)">{live.error ?? row.last_error}</p>
      ) : null}
      <div className="mt-4">
        <Button variant="secondary" size="sm" onClick={onCheck} disabled={live.state === "loading"}>
          {live.state === "loading" ? tr("Revisando…") : tr("Revisar ahora")}
        </Button>
      </div>
    </div>
  );
}
