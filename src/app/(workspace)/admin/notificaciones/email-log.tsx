"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, DataTable, EmptyState, useToast } from "@/components/ui";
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
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-(--ink)">{tr("Correos recientes")}</h2>
          <p className="text-xs text-(--ink-muted)">{tr("Se envían cada 2 minutos desde notificaciones@gpomaya.com. Si uno falla se reintenta hasta 3 veces.")}</p>
        </div>
        <Button variant="secondary" disabled={pending} onClick={test}>
          {pending ? "…" : tr("Mandarme un correo de prueba")}
        </Button>
      </div>
      <DataTable
        rows={rows}
        rowKey={(r) => r.id}
        columns={[
          { key: "cuando", header: tr("Cuándo"), card: "meta", className: "whitespace-nowrap text-xs text-(--ink-muted)", cell: (r) => whenFmt.format(new Date(r.email_sent_at ?? r.created_at)) },
          { key: "para", header: tr("Para"), card: "title", cell: (r) => <span className="block"><span className="block text-(--ink)">{r.person ?? "—"}</span><span className="block text-xs text-(--ink-muted)">{r.email ?? ""}</span></span> },
          { key: "aviso", header: tr("Aviso"), card: "sub", className: "max-w-80", cell: (r) => r.title },
          {
            key: "estado",
            header: tr("Estado"),
            card: "status",
            cell: (r) => (
              <span className="block">
                <Badge tone={TONE[r.email_status]}>{tr(LABEL[r.email_status])}</Badge>
                {r.email_error && <span className="mt-1 block max-w-56 break-words text-xs text-danger">{r.email_error}</span>}
              </span>
            ),
          },
        ]}
        empty={<EmptyState compact title={tr("Todavía no se ha mandado ningún aviso por correo")} />}
      />
    </section>
  );
}
