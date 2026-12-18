"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Badge, Button, cn, Dialog, DocColumn, DocColumns, DocField, DocSub, Field, Input, MenuItem, MoreMenu, Notice, NoticeStack, PageHeader, Textarea, Totals, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { r2, receiptAdvance, type Receipt } from "@/lib/erp/receipts";
import { money } from "../../../sales/shared";
import { fmtDate } from "../../../purchases/shared";
import { METHOD_LABEL } from "../../pagos-proveedores/shared";
import { voidReceipt } from "../actions";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";

/** Tarjeta del documento (mismo molde que el pedido). */
const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";
const LINK = "font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)";

/** Cobro de cliente: datos del depósito, a qué facturas y pedidos se aplicó, ajustes por redondeo y anulación. */
export function ReceiptView({ receipt: r, canManage, people, userId, today }: { receipt: Receipt; canManage: boolean; people: Record<string, string>; userId: string; today: string }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [voiding, setVoiding] = useState(false);
  const [stale, setStale] = useState(false);
  const own = useRef(0);
  const live = r.status === "registrado";
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("tú") : (people[id] ?? "—"));
  const cur = r.currency_code;

  useRealtime<Record<string, unknown>>(
    ["erp:receivables:all"],
    ({ record }) => {
      if (record?.receipt_id !== r.id) return;
      if (Date.now() - own.current > 4000) setStale(true);
      router.refresh();
    },
    { onResync: () => router.refresh() },
  );
  useEffect(() => { if (stale) { const t = setTimeout(() => setStale(false), 6000); return () => clearTimeout(t); } }, [stale]);

  const doVoid = (reason: string, on: string) =>
    start(async () => {
      own.current = Date.now();
      const res = await voidReceipt(r.id, reason, on);
      if (!res.ok) return void toast.error(res.error);
      toast.ok(tr("Cobro anulado"));
      setVoiding(false);
      router.refresh();
    });

  const apps = r.apps;
  const toInvoices = r2(apps.filter((a) => a.kind === "factura" && (a.status === "registrado" || !live)).reduce((s, a) => s + a.amount, 0));
  const advance = live ? receiptAdvance(r) : r2(apps.filter((a) => a.kind === "anticipo").reduce((s, a) => s + a.amount, 0));
  const rounded = r2(r.roundings.filter((x) => x.status === "vigente" || !live).reduce((s, x) => s + x.amount, 0));

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/erp/accounting/cobros", label: tr("Cobros") }}
        title={<>{tr("Cobro")} <span className="tabular-nums">{r.folio}</span></>}
        status={<Badge tone={!live ? "danger" : advance > 0 ? "info" : "ok"}>{!live ? tr("Anulado") : advance > 0 ? tr("Con anticipo") : tr("Aplicado")}</Badge>}
        lead={<>{r.account_name} · {fmtDate(r.received_on)}</>}
        actions={
          canManage && live ? (
            <MoreMenu label={tr("Más acciones del cobro")}>
              {() => <MenuItem tone="danger" onClick={() => setVoiding(true)}>{tr("Anular cobro")}</MenuItem>}
            </MoreMenu>
          ) : undefined
        }
      />

      <NoticeStack max={1}>
        {!live && (
          <Notice tone="danger" title={tr("Cobro anulado el {d}", { d: fmtDate(r.voided_on) })}>
            {r.void_reason ? `${r.void_reason.trim().replace(/[.;,]?$/, ".")} ` : ""}{tr("Sus documentos volvieron a quedar con saldo y sus pólizas se revirtieron.")}
          </Notice>
        )}
        {stale && (
          <Notice tone="info" title={tr("Otra persona actualizó este cobro")} onDismiss={() => setStale(false)}>
            {tr("Ya ves la versión más reciente.")}
          </Notice>
        )}
      </NoticeStack>

      <DocColumns>
        <DocColumn>
          <section className={cn(CARD, "max-lg:order-1")}>
            <h2 className="px-5 pb-1 pt-4 text-base font-medium text-(--ink)">{tr("Datos del cobro")}</h2>
            <dl className="grid gap-x-8 gap-y-5 px-5 pb-5 pt-3 sm:grid-cols-2">
              <DocField label={tr("Cliente")}>
                {r.account_name}
                <DocSub><Link className={LINK} href={`/erp/lists/clientes/${r.account_id}/estado-de-cuenta`}>{tr("Estado de cuenta")}</Link></DocSub>
              </DocField>
              <DocField label={tr("Entró en")}>
                {r.bank_name ? `${r.bank_name} ${cur}${r.bank_last4 ? ` · ${r.bank_last4}` : ""}` : "—"}
                <DocSub>{[fmtDate(r.received_on), `${tl(METHOD_LABEL[r.method])}${r.reference ? ` · ${r.reference}` : ""}`].join(" · ")}</DocSub>
                <DocSub>{tr("Registró {name}", { name: name(r.created_by) })}</DocSub>
              </DocField>
              {r.notes && (
                <DocField label={tr("Notas internas")} className="sm:col-span-2">
                  <span className="whitespace-pre-line text-table font-normal">{r.notes}</span>
                </DocField>
              )}
            </dl>
          </section>

          <section className={cn(CARD, "max-lg:order-3")}>
            <header className="px-5 pb-2 pt-4">
              <h2 className="text-base font-medium text-(--ink)">{tr("Aplicaciones")}</h2>
              <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("A qué facturas y pedidos del cliente se aplicó el depósito.")}</p>
            </header>
            <ul className="divide-y divide-(--border-card) border-t border-(--border-card)">
              {apps.map((a) => {
                const off = a.status === "anulado";
                return (
                  <li key={a.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5", off && "opacity-60")}>
                    <div className="min-w-0 flex-1">
                      <Link href={`/erp/sales/pedidos/${a.order_id}`} className={cn("text-table font-medium text-(--ink) hover:underline", off && live && "line-through")}>
                        {a.kind === "factura" ? tr("Factura de la remisión {f}", { f: a.delivery_folio ?? "" }) : tr("Anticipo del pedido {f}", { f: a.order_folio })}
                      </Link>
                      <p className="mt-0.5 text-xs text-(--ink-muted)">
                        {[a.kind === "factura" ? tr("Pedido {f}", { f: a.order_folio }) : a.project, a.cfdi_uuid ? `UUID ${a.cfdi_uuid.slice(0, 8).toUpperCase()}` : null, a.folio].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <span className={cn("text-table font-medium tabular-nums text-(--ink)", off && live && "line-through")}>{money(a.amount, cur)}</span>
                  </li>
                );
              })}
              {r.roundings.map((x) => (
                <li key={x.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5", x.status === "anulado" && "opacity-60")}>
                  <div className="min-w-0 flex-1">
                    <p className="text-table font-medium text-(--ink)">{tr("Ajuste por redondeo · factura de la remisión {f}", { f: x.delivery_folio })}</p>
                    <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("Cierra el saldo de centavos; no entra al banco.")}</p>
                  </div>
                  <span className="text-table tabular-nums text-(--ink-muted)">{money(x.amount, cur)}</span>
                </li>
              ))}
            </ul>
          </section>
        </DocColumn>

        <DocColumn>
          <aside className={cn(CARD, "p-5 max-lg:order-2")}>
            <h2 className="mb-4 text-base font-medium text-(--ink)">{tr("Resumen")}</h2>
            <Totals
              rows={[
                { key: "amt", label: `${tr("Monto recibido")} ${cur}`, value: money(r.amount, cur), kind: "total" },
                ...(cur !== "MXN" && r.exchange_rate ? [{ key: "mxn", label: tr("En pesos (TC {rate})", { rate: Number(r.exchange_rate).toFixed(4) }), value: money(r2(r.amount * r.exchange_rate), "MXN"), kind: "muted" as const }] : []),
                { key: "inv", label: tr("Aplicado a facturas"), value: money(toInvoices, cur) },
                { key: "adv", label: tr("Anticipo de pedidos"), value: money(advance, cur) },
                ...(rounded > 0 ? [{ key: "rnd", label: tr("Ajuste por redondeo"), value: money(rounded, cur), kind: "muted" as const }] : []),
              ]}
            />
          </aside>
        </DocColumn>
      </DocColumns>

      {voiding && <VoidDialog folio={r.folio} receivedOn={r.received_on} today={today} pending={pending} onClose={() => setVoiding(false)} onSave={doVoid} />}
    </div>
  );
}

function VoidDialog({ folio, receivedOn, today, pending, onClose, onSave }: { folio: string; receivedOn: string; today: string; pending: boolean; onClose: () => void; onSave: (reason: string, on: string) => void }) {
  const tr = useTr(ERP_ACCOUNTING);
  const [reason, setReason] = useState("");
  const [on, setOn] = useState(today);
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Anular cobro {folio}", { folio })}
      description={tr("Para depósitos capturados por error o devueltos por el banco. Sus facturas y pedidos vuelven a quedar con saldo y sus pólizas se revierten. Un pedido que se quede sin su anticipo mínimo regresa a «por confirmar».")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button variant="danger" disabled={pending || !reason.trim() || !on} onClick={() => onSave(reason, on)}>{tr("Anular cobro")}</Button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label={tr("Motivo")} htmlFor="cv-why"><Textarea id="cv-why" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <Field label={tr("Fecha de anulación")} htmlFor="cv-date"><Input id="cv-date" type="date" min={receivedOn} max={today} value={on} onChange={(e) => setOn(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}
