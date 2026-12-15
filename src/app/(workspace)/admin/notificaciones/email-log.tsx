"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Card, useToast } from "@/components/ui";
import { useTr } from "@/lib/i18n/client";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import { dateFormat } from "@/lib/i18n/format";
import { sendTestEmail } from "./actions";

export type EmailLogRow = { id: string; created_at: string; person: string | null; email: string | null; title: string; email_status: "pendiente" | "enviado" | "fallido"; email_sent_at: string | null; email_error: string | null; email_attempts: number };

const whenFmt = dateFormat({ day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
const TONE = { enviado: "ok", pendiente: "info", fallido: "danger" } as const;
const LABEL = { enviado: "Enviado", pendiente: "En cola", fallido: "Falló" } as const;

/** Correos recientes y prueba de envío (Administración → Avisos). */
export function EmailLog({ rows }: { rows: EmailLogRow[] }) {
  const tr = useTr(ADMIN);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();

  const test = () =>
    start(async () => {
      const r = await sendTestEmail();
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Correo de prueba enviado a {to}. Revisa tu bandeja (y spam).", { to: r.to }));
      router.refresh();
    });

  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
        <div>
          <h2 className="text-base font-medium text-ink">{tr("Correos recientes")}</h2>
          <p className="text-xs text-ink-muted">{tr("Se envían cada 2 minutos desde notificaciones@gpomaya.com. Si uno falla se reintenta hasta 3 veces.")}</p>
        </div>
        <Button size="sm" variant="secondary" disabled={pending} onClick={test}>
          {pending ? "…" : tr("Mandarme un correo de prueba")}
        </Button>
      </div>
      {rows.length === 0 ? (
        <p className="border-t border-card-border px-6 py-8 text-center text-sm text-ink-muted">{tr("Todavía no se ha mandado ningún aviso por correo.")}</p>
      ) : (
        <div className="overflow-x-auto border-t border-card-border">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-muted">
                <th className="px-6 py-2.5 font-medium">{tr("Cuándo")}</th>
                <th className="px-4 py-2.5 font-medium">{tr("Para")}</th>
                <th className="px-4 py-2.5 font-medium">{tr("Aviso")}</th>
                <th className="px-4 py-2.5 font-medium">{tr("Estado")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-card-border align-top">
                  <td className="whitespace-nowrap px-6 py-3 text-xs text-ink-muted">{whenFmt.format(new Date(r.email_sent_at ?? r.created_at))}</td>
                  <td className="px-4 py-3">
                    <p className="text-ink">{r.person ?? "—"}</p>
                    <p className="text-xs text-ink-muted">{r.email ?? ""}</p>
                  </td>
                  <td className="max-w-80 px-4 py-3 text-ink">{r.title}</td>
                  <td className="px-4 py-3">
                    <Badge tone={TONE[r.email_status]}>{tr(LABEL[r.email_status])}</Badge>
                    {r.email_error && <p className="mt-1 max-w-56 break-words text-[11px] text-danger">{r.email_error}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
