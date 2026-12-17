"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert, Badge, Button, Checkbox, Dialog, Field, Input, SignaturePad, cn, useToast } from "@/components/ui";
import { formatQty } from "@/lib/erp/inventory";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { money } from "./shared";
import { createNotice, linkNotice, revokeNotice, signNotice } from "./notice-actions";
import { storageStatus, type ReadyNotice } from "./notice-shared";
import { SelectionUnits } from "./selection-ui";
import { SignLinkDialog } from "./sign-link-dialog";

const fmtDate = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" }).format(new Date(d.length === 10 ? `${d}T12:00:00` : d));

/**
 * Aviso de material disponible: cuando las placas del pedido ya están en León, se avisa al cliente y desde ese día
 * corren los días sin costo de almacenaje. El cliente firma «Enterado» (en persona o por enlace).
 */
export function NoticeCard({ orderId, notices, inWarehouse, fee, currency, canManage, canPrepare }: {
  orderId: string;
  /** Avisos del pedido, el más reciente primero (sin los reemplazados). */
  notices: ReadyNotice[];
  /** Placas que siguen asignadas (aún no salen). */
  inWarehouse: Set<string>;
  /** Tarifa de almacenaje por m² al día; null = aún no definida. */
  fee: number | null;
  currency: string;
  canManage: boolean;
  /** El pedido está confirmado: se puede revisar si hay material en bodega. */
  canPrepare: boolean;
}) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [signing, setSigning] = useState<ReadyNotice | null>(null);
  const [linking, setLinking] = useState<ReadyNotice | null>(null);
  const current = notices.find((n) => n.status === "pendiente" || n.status === "enviada") ?? null;
  const history = notices.filter((n) => n.status === "firmada" || (n.status === "enviada" && n !== current));
  if (!notices.length && !canPrepare) return null;

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) toast.error(r.error ?? tr("No se pudo guardar."));
      else { toast.ok(ok); router.refresh(); }
    });

  return (
    <section className="space-y-3 rounded-(--radius-card) border border-(--border-card) bg-white px-5 pb-5 pt-4 shadow-(--shadow-card)">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-medium text-(--ink)">{tr("Material disponible")}</h2>
          <p className="text-xs text-(--ink-muted)">{tr("Avisa al cliente que su material ya está en León. Desde el aviso corren los días sin costo de almacenaje.")}</p>
        </div>
        {canManage && canPrepare && !current && (
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => act(() => createNotice(orderId), tr("Aviso preparado"))}>{tr("Revisar material en bodega")}</Button>
        )}
      </div>

      {!notices.length && <p className="text-xs text-(--ink-muted)">{tr("Cuando las placas del pedido estén en bodega, el aviso se prepara solo y te llega un aviso.")}</p>}

      {current && (
        <NoticeBlock notice={current} inWarehouse={inWarehouse} fee={fee} currency={currency}>
          {canManage && (
            <div className="flex flex-wrap justify-end gap-2">
              <Link href={`/imprimir/aviso/${current.id}`} target="_blank" className="inline-flex h-8 items-center rounded-full px-3 text-sm text-(--ink-muted) hover:text-(--ink)">{tr("Imprimir")}</Link>
              {current.status === "enviada" && current.link_expires_at && !current.link_revoked_at && (
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => act(() => revokeNotice(current.id), tr("Enlace revocado"))}>{tr("Revocar enlace")}</Button>
              )}
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => setLinking(current)}>{current.status === "enviada" ? tr("Enviar enlace nuevo") : tr("Enviar aviso")}</Button>
              <Button size="sm" disabled={pending} onClick={() => setSigning(current)}>{tr("Firmar aquí")}</Button>
            </div>
          )}
        </NoticeBlock>
      )}

      {history.map((n) => (
        <NoticeBlock key={n.id} notice={n} inWarehouse={inWarehouse} fee={fee} currency={currency} compact>
          <div className="flex justify-end">
            <Link href={`/imprimir/aviso/${n.id}`} target="_blank" className="text-xs font-medium text-(--ink) hover:underline">{tr("Ver PDF")}</Link>
          </div>
        </NoticeBlock>
      ))}

      {fee === null && notices.some((n) => n.free_until) && (
        <p className="text-xs text-(--ink-muted)">{tr("La tarifa de almacenaje aún no está definida (Configuración → Documentos impresos).")}</p>
      )}

      {signing && <NoticeSignDialog notice={signing} onClose={() => setSigning(null)} />}
      {linking && (
        <SignLinkDialog
          title={tr("Enviar aviso de material disponible")}
          description={tr("El cliente abre el enlace, ve su material y la política de almacenaje y firma «Enterado». Al enviarlo empiezan a correr los días sin costo. El enlace vence en 7 días.")}
          docName={`el aviso de material disponible ${linking.folio}`}
          sentTo={linking.link_sent_to}
          resend={linking.status === "enviada"}
          create={(to) => linkNotice(linking.id, to)}
          onClose={() => setLinking(null)}
        />
      )}
    </section>
  );
}

function NoticeBlock({ notice: n, inWarehouse, fee, currency, compact, children }: { notice: ReadyNotice; inWarehouse: Set<string>; fee: number | null; currency: string; compact?: boolean; children?: React.ReactNode }) {
  const tr = useTr(ERP_SALES);
  const st = storageStatus(n, inWarehouse, fee);
  const badge = n.status === "firmada" ? { tone: "ok" as const, label: tr("Cliente enterado") }
    : n.status === "enviada" ? { tone: "warning" as const, label: tr("Enviado · sin firmar") }
    : { tone: "neutral" as const, label: tr("Por enviar") };
  return (
    <div className={cn("space-y-3 rounded-xl p-3", compact ? "border border-(--border-card)" : "bg-(--surface-subtle)/50")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-medium text-(--ink)">{n.folio}</span>
        <Badge tone={badge.tone}>{badge.label}</Badge>
        {st?.expired && <Badge tone="danger">{tr("Corre almacenaje")}</Badge>}
        {n.signed_at && <span className="text-xs text-(--ink-muted)">{tr("firmó {name}", { name: n.signed_name ?? "—" })} · {fmtDate(n.signed_at)} · {n.signed_via === "enlace" ? tr("por enlace") : tr("en persona")}</span>}
      </div>
      <div className={cn("grid gap-3", st ? "lg:grid-cols-[1.4fr_1fr]" : "")}>
        {compact ? (
          <p className="text-sm text-(--ink)">{tr("{n} placas", { n: n.units.length })} · {formatQty(n.total_qty, n.units[0]?.unit_code ?? "M2")}</p>
        ) : (
          <SelectionUnits units={n.units} />
        )}
        {st && n.ready_since && n.free_until && (
          <div className="space-y-1 rounded-xl bg-white px-3 py-2 text-sm">
            <Row k={tr("Disponible desde")} v={fmtDate(n.ready_since)} />
            <Row k={tr("Sin costo hasta")} v={fmtDate(n.free_until)} />
            <Row k={tr("Placas en bodega")} v={`${st.pending} de ${n.units.length}`} />
            <Row k={tr("Días en bodega")} v={`${st.daysIn} de ${n.free_days}`} strong />
            {st.expired && <Row k={tr("Almacenaje acumulado")} v={st.amount === null ? tr("{d} días × {m2} m² (falta tarifa)", { d: st.daysOver, m2: st.m2 }) : money(st.amount, currency)} strong />}
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-(--surface-subtle)">
              <div className={cn("h-full rounded-full", st.expired ? "bg-danger" : "bg-ok")} style={{ width: `${Math.min(100, Math.round((st.daysIn / Math.max(1, n.free_days)) * 100))}%` }} />
            </div>
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", strong && "border-t border-(--border-card) pt-1 font-semibold")}>
      <span className="text-(--ink-muted)">{k}</span>
      <span className="tabular-nums text-(--ink)">{v}</span>
    </div>
  );
}

/** Firma «Enterado» en persona (si el cliente viene a la bodega o al showroom). */
function NoticeSignDialog({ notice, onClose }: { notice: ReadyNotice; onClose: () => void }) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [accept, setAccept] = useState(false);
  const [png, setPng] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = name.trim().length >= 3 && accept && !!png;
  const save = () =>
    start(async () => {
      setError(null);
      const r = await signNotice(notice.id, { name, accept, signature: png });
      if (!r.ok) setError(r.error);
      else { toast.ok(tr("Cliente enterado")); onClose(); router.refresh(); }
    });
  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={false}
      size="lg"
      title={tr("Aviso {folio}: firma de enterado", { folio: notice.folio })}
      description={tr("Si todavía no se había enviado, los días sin costo empiezan a correr hoy.")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={!ready || pending} onClick={save}>{tr("Firmar de enterado")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="max-h-56 overflow-y-auto"><SelectionUnits units={notice.units} /></div>
        <p className="rounded-xl bg-(--surface-subtle) px-3 py-2 text-sm text-(--ink)">{notice.notice_text ?? tr("El texto con las fechas se completa al firmar.")}</p>
        <Field label={tr("Nombre de quien firma")} htmlFor="ntc-name">
          <Input id="ntc-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </Field>
        <SignaturePad onChange={setPng} label={tr("Firme aquí")} clearLabel={tr("Borrar")} />
        <Checkbox label={tr("Enterado: el material está disponible y conozco la política de almacenaje")} checked={accept} onChange={(e) => setAccept(e.target.checked)} />
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Dialog>
  );
}
