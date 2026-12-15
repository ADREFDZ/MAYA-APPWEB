"use client";

import { useState, useTransition } from "react";
import { Badge, Card, Select, Switch, Tooltip, useToast } from "@/components/ui";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import { EVENTS, SOUNDS, SOUND_LABEL, type SoundKey } from "@/lib/notifications/events";
import { playSound } from "@/lib/notifications/sounds";
import { saveNotificationSetting } from "./actions";

type Row = { event: string; email_enabled: boolean; sound: SoundKey };
const LATER: Record<string, string> = { importar: "Después de importar Monday", publicar: "Al publicar la app" };

export function NotificationsAdmin({ initial }: { initial: Row[] }) {
  const tr = useTr(ADMIN);
  const tl = useTrLoose(ADMIN);
  const toast = useToast();
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(initial.map((r) => [r.event, r])));
  const [, start] = useTransition();

  const save = (event: string, patch: Partial<Row>) => {
    const before = rows[event];
    if (!before) return;
    const next = { ...before, ...patch };
    setRows((r) => ({ ...r, [event]: next })); // al instante; se revierte si falla
    start(async () => {
      const res = await saveNotificationSetting(event, next.email_enabled, next.sound);
      if (!res.ok) {
        setRows((r) => ({ ...r, [event]: before }));
        toast.error(res.error);
      }
    });
  };

  if (!initial.length) return <p className="text-sm text-ink-muted">{tr("Falta correr la migración de avisos en Supabase.")}</p>;

  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className="border-b border-card-border text-left text-xs text-ink-muted">
            <th className="px-6 py-3 font-medium">{tr("Aviso")}</th>
            <th className="px-4 py-3 font-medium">{tr("Campanita")}</th>
            <th className="px-4 py-3 font-medium">{tr("Correo")}</th>
            <th className="px-4 py-3 font-medium">{tr("Sonido en la app")}</th>
          </tr>
        </thead>
        <tbody>
          {EVENTS.map((e) => {
            const r = rows[e.key];
            if (!r) return null;
            return (
              <tr key={e.key} className="border-b border-card-border last:border-0">
                <td className="px-6 py-4">
                  <p className="font-medium text-ink">{tl(e.label)}</p>
                  <p className="text-xs text-ink-muted">{tl(e.description)}</p>
                </td>
                <td className="px-4 py-4 text-xs text-ink-muted">{tr("Siempre")}</td>
                <td className="px-4 py-4">
                  {e.email === null ? (
                    <span className="text-xs text-ink-muted">{tr("Solo campanita")}</span>
                  ) : e.email === "ahora" ? (
                    <Switch size="sm" label={`${tr("Correo")} · ${tl(e.label)}`} checked={r.email_enabled} onChange={(v) => save(e.key, { email_enabled: v })} />
                  ) : (
                    <Badge>{tl(LATER[e.email])}</Badge>
                  )}
                </td>
                <td className="px-4 py-4">
                  <div className="flex items-center gap-2">
                    <Select aria-label={`${tr("Sonido")} · ${tl(e.label)}`} value={r.sound} onChange={(ev) => save(e.key, { sound: ev.target.value as SoundKey })} className="h-9 w-36 text-xs">
                      {SOUNDS.map((s) => (
                        <option key={s} value={s}>
                          {tl(SOUND_LABEL[s])}
                        </option>
                      ))}
                    </Select>
                    <Tooltip content={tr("Escuchar")}>
                      <button
                        type="button"
                        aria-label={`${tr("Escuchar")} · ${tl(SOUND_LABEL[r.sound])}`}
                        disabled={r.sound === "ninguno"}
                        onClick={() => playSound(r.sound, { force: true })}
                        className="flex size-9 items-center justify-center rounded-full border border-(--border-card) bg-white text-ink hover:bg-(--surface-subtle) disabled:opacity-40"
                      >
                        <svg viewBox="0 0 24 24" className="size-3.5" fill="currentColor" aria-hidden>
                          <path d="M8 5v14l11-7z" />
                        </svg>
                      </button>
                    </Tooltip>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="border-t border-card-border px-6 py-3 text-xs text-ink-muted">
        {tr("Los avisos de seguridad (contraseña y dispositivos de verificación) siempre se mandan por correo. Cada persona puede apagar el sonido para sí misma en Mi perfil.")}
      </p>
    </Card>
  );
}
