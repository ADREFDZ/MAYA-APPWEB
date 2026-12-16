"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, Checkbox, Dialog, Field, Input, Select, Textarea, cn, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { BackLink } from "@/components/layout/back-link";
import { formatDims, formatQty } from "@/lib/erp/inventory";
import { money } from "../../shared";
import { FULFILLMENT_LABEL } from "../../orders-shared";
import { authorizeDelivery, cancelDelivery, confirmDelivery, createReturn, prepareDelivery } from "../../deliveries-actions";
import { DELIVERY_STATUS_LABEL, DELIVERY_STATUS_TONE, RETURN_CONDITION_LABEL, RETURN_REASON_LABEL, type DeliveryLine, type DeliveryRow, type DeliverySlab, type ReturnedLine } from "../../deliveries-shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { dateFormat } from "@/lib/i18n/format";
import { cancelInvoice, registerInvoice } from "../../invoices-actions";
import { InvoiceDialog } from "../../invoice-ui";
import { shortUuid, type StatementRow } from "../../invoices-shared";
import { ActCard } from "../../act-ui";
import { DeliveryPhotos } from "../../delivery-photos";
import type { ActLine, DeliveryAct, DeliveryPhoto } from "../../acts-shared";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
const dateFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" });
const whenFmt = dateFormat({ day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
const fmtDate = (d: string) => dateFmt.format(new Date(d.length === 10 ? `${d}T12:00:00` : d));

/**
 * Hoja de surtido → remisión. Ventas la pide; Almacén prepara («surtida») y confirma la salida (fecha, quién recibe,
 * vehículo, chofer). Con saldo por cobrar, primero autoriza Gerencia o Cobranza.
 */
export function DeliveryView({
  delivery: d,
  lines,
  slabs,
  people,
  returned = {},
  userId,
  canWarehouse,
  canAuthorize,
  canCancel,
  topic,
  statementRow = null,
  available = 0,
  canCollect = false,
  photos = [],
  act = null,
  actLines = [],
  canAct = false,
}: {
  delivery: DeliveryRow;
  lines: DeliveryLine[];
  slabs: Record<string, DeliverySlab>;
  people: Record<string, string>;
  returned?: Record<string, ReturnedLine>;
  userId: string;
  canWarehouse: boolean;
  canAuthorize: boolean;
  canCancel: boolean;
  topic: string;
  /** Esta entrega en el estado de cuenta del pedido (factura, anticipo aplicado y saldo). */
  statementRow?: StatementRow | null;
  available?: number;
  canCollect?: boolean;
  /** Fotos de la carga y de los detalles del acta (con enlace temporal). */
  photos?: DeliveryPhoto[];
  act?: DeliveryAct | null;
  /** Renglones para el acta si aún no existe. */
  actLines?: ActLine[];
  /** Firmar o enviar el acta (Almacén, vendedor del pedido o Cobranza). */
  canAct?: boolean;
}) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, setDialog] = useState<"confirm" | "authorize" | "cancel" | "return" | "invoice" | "cancelInvoice" | null>(null);
  const [stale, setStale] = useState(false);
  const own = useRef(0);
  const o = d.sales_orders;
  const cur = o?.currency_code ?? "MXN";
  const balance = o ? Math.round((Number(o.total) - Number(o.paid_total)) * 100) / 100 : 0;
  const open = d.status === "por_surtir" || d.status === "surtida";
  // Plan de Marco: se factura antes de cargar y el saldo de esa factura se cobra antes de que salga.
  const inv = statementRow?.invoice ?? null;
  const invBalance = inv ? Math.round(Number(inv.balance) * 100) / 100 : 0;
  const missingInvoice = open && !inv;
  const needsAuth = open && !!inv && invBalance > 0.005 && !d.authorized_at;
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("tú") : (people[id] ?? "—"));
  const customer = o?.accounts ? (o.accounts.trade_name || o.accounts.legal_name) + (o.accounts.customer_number ? ` (${o.accounts.customer_number})` : "") : "—";
  const cargaPhotos = photos.filter((p) => p.kind === "carga");
  const actSigned = act?.status === "firmada";
  const missingPhoto = open && cargaPhotos.length === 0;
  const totalM2 = lines.filter((l) => l.unit_code === "M2").reduce((s, l) => s + Number(l.qty), 0);

  const markOwn = () => { own.current = Date.now(); };
  // El aviso de «otra persona actualizó» se quita solo.
  useEffect(() => {
    if (!stale) return;
    const t = setTimeout(() => setStale(false), 6000);
    return () => clearTimeout(t);
  }, [stale]);

  useRealtime<Record<string, unknown>>(
    [topic],
    ({ record }) => {
      if (record?.id !== d.id && record?.id !== d.order_id) return;
      if (Date.now() - own.current > 8000) setStale(true);
      router.refresh();
    },
    { onResync: () => router.refresh() },
  );

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string) =>
    start(async () => {
      own.current = Date.now();
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? tr("No se pudo."));
      toast.ok(okMsg);
      setDialog(null);
      router.refresh();
    });

  return (
    <div className="space-y-5">
      <BackLink fallback="/erp/sales/remisiones" fallbackLabel="Remisiones" />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-(--ink) sm:text-2xl">
            {d.status === "entregada" ? tr("Remisión") : tr("Hoja de surtido")} <span className="font-mono">{d.folio}</span>
            {d.warehouses?.code && <span className="text-(--ink-muted)"> @ {d.warehouses.code}</span>}
          </h1>
          <p className="mt-1 text-xs text-(--ink-muted)">
            Pedida {whenFmt.format(new Date(d.created_at))} por {name(d.created_by)} ·{" "}
            <Link href={`/erp/sales/pedidos/${d.order_id}`} className="font-medium text-(--ink) hover:underline">Pedido {o?.folio}</Link>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={DELIVERY_STATUS_TONE[d.status]}>{tl(DELIVERY_STATUS_LABEL[d.status])}</Badge>
          <a href={`/imprimir/remision/${d.id}`} target="_blank" rel="noreferrer" className="rounded-full border border-(--border-card) px-3 py-1.5 text-xs font-medium text-(--ink) hover:bg-(--surface-subtle)">{tr("Imprimir")}</a>
          {open && canCancel && <Button size="sm" variant="ghost" onClick={() => setDialog("cancel")}>{tr("Cancelar")}</Button>}
        </div>
      </div>

      {/* Pasos: surtir → facturar → cobrar el saldo → cargar */}
      {d.status !== "cancelada" ? (
        <ol className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: tr("Hoja de surtido"), done: true, when: d.created_at },
            { label: tr("Surtida por Almacén"), done: d.status !== "por_surtir", when: d.prepared_at },
            { label: tr("Facturada"), done: !!inv || d.status === "entregada", when: inv?.cfdi_date ?? null },
            { label: tr("Saldo cobrado"), done: (!!inv && invBalance <= 0.005) || d.status === "entregada", when: null, note: inv && invBalance > 0.005 && d.authorized_at ? tr("salida autorizada") : null },
            { label: tr("Salió (remisión)"), done: d.status === "entregada", when: d.delivered_on },
            { label: tr("Recibida por el cliente"), done: actSigned, when: act?.signed_at ?? null, note: d.status === "entregada" && !actSigned ? tr("falta el acta firmada") : null },
          ].map((s, i) => (
            <li key={i} className={cn("rounded-xl border px-3 py-2", s.done ? "border-(--ink) bg-(--surface-subtle) text-(--ink)" : "border-(--border-card) text-(--ink-muted)")}>
              <span className="font-medium">{i + 1}. {s.label}</span>
              {s.done && s.when && <span className="block text-(--ink-muted)">{fmtDate(s.when)}</span>}
              {s.note && <span className="block text-warning">{s.note}</span>}
            </li>
          ))}
        </ol>
      ) : (
        <Alert tone="danger">Cancelada{d.cancel_reason ? `: ${d.cancel_reason}` : "."}</Alert>
      )}

      {stale && <Alert tone="info">{tr("Otra persona actualizó esta hoja; ya ves la versión más reciente.")}</Alert>}
      {missingInvoice && (
        <Alert tone="warning">
          {tr("Falta registrar la factura de esta entrega: se factura antes de cargar.")}
          {d.status === "por_surtir" && <span className="block text-xs">{tr("Primero Almacén la marca como surtida.")}</span>}
          {canCollect && d.status === "surtida" && statementRow && <Button size="sm" className="ml-3" onClick={() => setDialog("invoice")}>{tr("Registrar factura")}</Button>}
        </Alert>
      )}
      {needsAuth && (
        <Alert tone="warning">
          {tr("La factura tiene saldo por cobrar de {amount}. Para que salga el material, se cobra o Gerencia o Cobranza lo autoriza.", { amount: money(invBalance, cur) })}
          {canCollect && inv && <Link href={`/erp/sales/pedidos/${d.order_id}?cobrar=${inv.id}`} className="ml-3 rounded-full bg-(--maya-neutral-black) px-3 py-1.5 text-xs font-medium !text-white">{tr("Registrar cobro")}</Link>}
          {canAuthorize && <Button size="sm" variant="secondary" className="ml-2" onClick={() => setDialog("authorize")}>{tr("Autorizar salida con saldo")}</Button>}
        </Alert>
      )}
      {d.authorized_at && (
        <Alert tone="info">
          Salida con saldo autorizada por {name(d.authorized_by)} el {whenFmt.format(new Date(d.authorized_at))}
          {d.balance_at_release !== null ? ` (saldo ${money(d.balance_at_release, cur)})` : ""}: {d.authorization_note}
        </Alert>
      )}

      {/* Cabecera */}
      <section className="grid gap-4 rounded-2xl border border-(--border-card) p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Info label={tr("Cliente")} value={customer} />
        <Info label={tr("Obra")} value={o?.project_name ?? "—"} />
        <Info label={tr("OC del cliente")} value={o?.customer_po ?? "—"} />
        <Info label={tr("Tipo")} value={tl(FULFILLMENT_LABEL[d.fulfillment_type])} />
        <Info label={tr("Fecha solicitada")} value={d.requested_date ? fmtDate(d.requested_date) : "—"} />
        <Info label={tr("Enviar a")} value={d.fulfillment_type === "recoge" ? tr("Recoge en bodega") : (d.ship_to ?? "—")} />
        <Info label={tr("Saldo del pedido")} value={money(balance, cur)} />
        <Info label={tr("Notas")} value={d.notes ?? "—"} />
        {d.status === "entregada" && (
          <>
            <Info label={tr("Salió el")} value={d.delivered_on ? fmtDate(d.delivered_on) : "—"} />
            <Info label={tr("Recibió")} value={d.received_by_name ?? "—"} />
            <Info label={tr("Vehículo · chofer")} value={[d.vehicle, d.driver].filter(Boolean).join(" · ") || "—"} />
            <Info label={tr("Confirmó (Almacén)")} value={name(d.delivered_by)} />
          </>
        )}
      </section>

      {/* Fotos de la carga: Almacén toma al menos una antes de confirmar la salida */}
      {d.status !== "cancelada" && (
        <section className="space-y-2 rounded-2xl border border-(--border-card) p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-(--ink)">{tr("Fotos de la carga")}</p>
              <p className="text-xs text-(--ink-muted)">{tr("Las placas y el vehículo cargado. Si el cliente reclama después, es la prueba de cómo salió el material.")}</p>
            </div>
            {missingPhoto && <Badge tone="warning">{tr("Falta al menos una")}</Badge>}
          </div>
          <DeliveryPhotos deliveryId={d.id} kind="carga" photos={cargaPhotos} canAdd={canWarehouse && !actSigned} canRemove={canWarehouse && open} onOwnChange={markOwn} />
        </section>
      )}

      {d.status === "entregada" && (
        <ActCard deliveryId={d.id} folio={d.folio} act={act} draftLines={actLines} photos={photos.filter((p) => p.kind === "acta")} canManage={canAct} onOwnChange={markOwn} />
      )}

      {inv && (
        <section className="grid gap-4 rounded-2xl border border-(--border-card) p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <Info label={tr("Factura")} value={`${inv.payment_method} · ${shortUuid(inv.cfdi_uuid)} · ${fmtDate(inv.cfdi_date)}`} />
          <Info label={tr("Total de la factura")} value={money(inv.total, cur)} />
          <Info label={tr("Anticipo aplicado")} value={`${money(inv.advance_applied, cur)}${inv.credit_note_uuid ? ` · ${tr("egreso")} ${shortUuid(inv.credit_note_uuid)}` : ""}`} />
          <Info label={tr("Cobrado · saldo")} value={`${money(inv.paid, cur)} · ${money(inv.balance, cur)}`} />
          {canCollect && d.status !== "entregada" && Number(inv.paid) <= 0 && (
            <div className="sm:col-span-2 lg:col-span-4">
              <Button size="sm" variant="ghost" onClick={() => setDialog("cancelInvoice")}>{tr("Cancelar factura")}</Button>
            </div>
          )}
        </section>
      )}

      {/* Renglones */}
      <section className="overflow-x-auto rounded-2xl border border-(--border-card)">
        <table className="w-full min-w-[860px] text-xs">
          <thead className="bg-(--surface-subtle) text-(--ink-muted)">
            <tr>
              <th className="px-3 py-2 text-left font-medium">{tr("Producto")}</th>
              <th className="px-3 py-2 text-left font-medium">{tr("Serie")}</th>
              <th className="px-3 py-2 text-left font-medium">{tr("Código")}</th>
              <th className="px-3 py-2 text-left font-medium">{tr("Bloque")}</th>
              <th className="px-3 py-2 text-left font-medium">{tr("Bundle")}</th>
              <th className="px-3 py-2 text-left font-medium">{tr("Ubicación")}</th>
              <th className="px-3 py-2 text-left font-medium">{tr("Rack")}</th>
              <th className="px-3 py-2 text-right font-medium">{tr("Medidas")}</th>
              <th className="px-3 py-2 text-right font-medium">{tr("Cantidad")}</th>
              {d.status === "entregada" && <th className="px-3 py-2 text-left font-medium">{tr("Devolución")}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {lines.map((l) => {
              const s = l.stock_unit_id ? slabs[l.stock_unit_id] : null;
              return (
                <tr key={l.id}>
                  <td className="px-3 py-2">
                    <span className="font-medium text-(--ink)">{l.sales_order_lines?.description ?? "—"}</span>
                    {l.sales_order_lines?.products?.sku && <span className="block font-mono text-(--ink-muted)">{l.sales_order_lines.products.sku}</span>}
                  </td>
                  <td className="px-3 py-2 font-mono">{s?.serial ?? ""}</td>
                  <td className="px-3 py-2 font-mono">{s?.barcode ?? ""}</td>
                  <td className="px-3 py-2">{s?.block ?? ""}</td>
                  <td className="px-3 py-2">{s?.bundle ?? ""}</td>
                  <td className="px-3 py-2">{s?.warehouse_code ?? ""}</td>
                  <td className="px-3 py-2">{s?.location_code ?? ""}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{s ? formatDims(s.length_cm, s.width_cm) : ""}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatQty(l.qty, l.unit_code)}</td>
                  {d.status === "entregada" && (
                    <td className="px-3 py-2">
                      {returned[l.id] ? (
                        <span title={returned[l.id].sales_returns?.notes ?? undefined}>
                          <Badge tone="warning">Devuelta {returned[l.id].sales_returns?.folio}</Badge>
                          <span className="block text-(--ink-muted)">{tl(RETURN_REASON_LABEL[returned[l.id].sales_returns?.reason ?? ""]) ?? ""} · {tl(RETURN_CONDITION_LABEL[returned[l.id].condition_status]) ?? ""}</span>
                        </span>
                      ) : (
                        ""
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-(--border-card) font-medium">
              <td className="px-3 py-2" colSpan={8}>{lines.filter((l) => l.stock_unit_id).length} placas</td>
              <td className="px-3 py-2 text-right tabular-nums">{totalM2 ? formatQty(totalM2, "M2") : ""}</td>
              {d.status === "entregada" && <td />}
            </tr>
          </tfoot>
        </table>
      </section>

      {d.status === "entregada" && canWarehouse && lines.some((l) => !returned[l.id]) && (
        <div className="flex justify-end">
          <Button size="sm" variant="secondary" onClick={() => setDialog("return")}>{tr("Registrar devolución")}</Button>
        </div>
      )}

      {/* Acciones de Almacén */}
      {open && (
        <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-between gap-2 border-t border-(--border-card) bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
          <p className="text-xs text-(--ink-muted)">{canWarehouse ? tr("Almacén: prepara el material y confirma la salida al entregarlo.") : tr("Almacén prepara y confirma la salida.")}</p>
          {canWarehouse && (
            <div className="flex gap-2">
              {d.status === "por_surtir" && <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => prepareDelivery(d.id), "Marcada como surtida")}>{tr("Marcar como surtida")}</Button>}
              <Button size="sm" disabled={pending || needsAuth || missingInvoice || missingPhoto} title={missingInvoice ? tr("Falta la factura de la entrega") : needsAuth ? tr("Falta cobrar el saldo o la autorización") : missingPhoto ? tr("Falta la foto de la carga") : undefined} onClick={() => setDialog("confirm")}>{tr("Confirmar salida")}</Button>
            </div>
          )}
        </div>
      )}

      {dialog === "return" && (
        <ReturnDialog
          lines={lines.filter((l) => !returned[l.id])}
          slabs={slabs}
          pending={pending}
          onClose={() => setDialog(null)}
          onSave={(v) => run(() => createReturn(d.id, v), tr("Devolución registrada: las placas regresaron a existencia"))}
        />
      )}
      {dialog === "confirm" && <ConfirmDialog pending={pending} onClose={() => setDialog(null)} onSave={(v) => run(() => confirmDelivery(d.id, v), tr("Salida confirmada: el material ya no está en existencia"))} />}
      {dialog === "authorize" && (
        <TextDialog title={tr("Autorizar salida con saldo")} description={tr("Saldo por cobrar: {amount}. Queda registrado con tu nombre.", { amount: money(inv ? invBalance : balance, cur) })} label={tr("Motivo")} pending={pending} confirm="Autorizar" onClose={() => setDialog(null)} onSave={(t) => run(() => authorizeDelivery(d.id, t), "Salida autorizada")} />
      )}
      {dialog === "invoice" && statementRow && (
        <InvoiceDialog row={statementRow} cur={cur} available={available} pending={pending} onClose={() => setDialog(null)}
          onSave={(v) => run(() => registerInvoice(d.id, v), tr("Factura registrada: ya se ve el saldo a cobrar antes de cargar"))} />
      )}
      {dialog === "cancelInvoice" && inv && (
        <TextDialog title={tr("Cancelar factura {uuid}", { uuid: shortUuid(inv.cfdi_uuid) })} description={tr("Cancela también el CFDI en la plataforma de facturación. Sus pólizas se revierten solas.")} label={tr("Motivo")} pending={pending} confirm={tr("Cancelar factura")} danger onClose={() => setDialog(null)} onSave={(t) => run(() => cancelInvoice(inv.id, t), tr("Factura cancelada"))} />
      )}
      {dialog === "cancel" && (
        <TextDialog title={tr("Cancelar {folio}", { folio: d.folio })} description={tr("Las placas siguen asignadas al pedido.")} label={tr("Motivo")} pending={pending} confirm={tr("Cancelar hoja")} danger onClose={() => setDialog(null)} onSave={(t) => run(() => cancelDelivery(d.id, t), tr("Hoja de surtido cancelada"))} />
      )}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-(--ink-muted)">{label}</p>
      <p className="mt-0.5 whitespace-pre-line font-medium text-(--ink)">{value}</p>
    </div>
  );
}

function ConfirmDialog({ pending, onClose, onSave }: { pending: boolean; onClose: () => void; onSave: (v: Record<string, unknown>) => void }) {
  const tr = useTr(ERP_SALES);
  const [v, setV] = useState({ delivered_on: today(), received_by_name: "", vehicle: "", driver: "", delivery_notes: "" });
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value })) });
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Confirmar salida (remisión)")}
      description={tr("Al confirmar, cada placa sale del inventario y queda «entregada» hasta que se facture.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || !v.received_by_name.trim()} onClick={() => onSave({ ...v, vehicle: v.vehicle || null, driver: v.driver || null, delivery_notes: v.delivery_notes || null })}>{tr("Confirmar salida")}</Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Fecha de salida")} htmlFor="dl-date"><Input id="dl-date" type="date" max={today()} {...f("delivered_on")} /></Field>
        <Field label={tr("Recibe *")} htmlFor="dl-rec" hint={tr("Nombre de quien recibe o recoge.")}><Input id="dl-rec" maxLength={200} {...f("received_by_name")} /></Field>
        <Field label={tr("Vehículo")} htmlFor="dl-veh"><Input id="dl-veh" maxLength={120} {...f("vehicle")} /></Field>
        <Field label={tr("Chofer")} htmlFor="dl-drv"><Input id="dl-drv" maxLength={120} {...f("driver")} /></Field>
        <Field label={tr("Notas de la entrega")} htmlFor="dl-notes" className="sm:col-span-2"><Textarea id="dl-notes" rows={2} maxLength={1000} {...f("delivery_notes")} /></Field>
      </div>
    </Dialog>
  );
}

function TextDialog({ title, description, label, confirm, danger, pending, onClose, onSave }: { title: string; description: string; label: string; confirm: string; danger?: boolean; pending: boolean; onClose: () => void; onSave: (t: string) => void }) {
  const tr = useTr(ERP_SALES);
  const [t, setT] = useState("");
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button variant={danger ? "danger" : "primary"} disabled={pending || !t.trim()} onClick={() => onSave(t)}>{confirm}</Button>
        </div>
      }
    >
      <Field label={label} htmlFor="td-text"><Textarea id="td-text" rows={3} maxLength={500} value={t} onChange={(e) => setT(e.target.value)} /></Field>
    </Dialog>
  );
}

function ReturnDialog({ lines, slabs, pending, onClose, onSave }: { lines: DeliveryLine[]; slabs: Record<string, DeliverySlab>; pending: boolean; onClose: () => void; onSave: (v: Record<string, unknown>) => void }) {
  const tr = useTr(ERP_SALES);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [receivedBy, setReceivedBy] = useState("");
  const count = Object.keys(picked).length;
  const toggle = (id: string) => setPicked((p) => { const n = { ...p }; if (n[id]) delete n[id]; else n[id] = "buena"; return n; });
  const valid = count > 0 && reason && (reason !== "otro" || notes.trim());
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("Registrar devolución")}
      description={tr("Las placas elegidas regresan a existencia en la bodega, sin rack, con la condición que indiques. El reembolso o la nota de crédito se manejan aparte.")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button
            disabled={pending || !valid}
            onClick={() => onSave({ reason, notes: notes.trim() || null, received_by_name: receivedBy.trim() || null, returned_on: null, lines: Object.entries(picked).map(([delivery_line_id, condition_status]) => ({ delivery_line_id, condition_status })) })}
          >
            Registrar devolución{count ? ` (${count})` : ""}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="max-h-72 space-y-1 overflow-y-auto rounded-2xl border border-(--border-card) p-2">
          {lines.map((l) => {
            const s = l.stock_unit_id ? slabs[l.stock_unit_id] : null;
            return (
              <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-2 py-1.5 hover:bg-(--surface-subtle)">
                <Checkbox
                  label={<span className="text-xs">{s ? <span className="font-mono font-semibold">{s.serial}</span> : null} {l.sales_order_lines?.description ?? ""} · {formatQty(l.qty, l.unit_code)}</span>}
                  checked={!!picked[l.id]}
                  onChange={() => toggle(l.id)}
                />
                {picked[l.id] && (
                  <select aria-label={tr("Condición")} value={picked[l.id]} onChange={(e) => setPicked((p) => ({ ...p, [l.id]: e.target.value }))} className="rounded-full border border-(--border-card) bg-white px-2 py-1 text-xs">
                    {Object.entries(RETURN_CONDITION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                )}
              </div>
            );
          })}
        </div>
        <Field label={tr("Motivo")} htmlFor="r-reason">
          <Select id="r-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">{tr("Elige…")}</option>
            {Object.entries(RETURN_REASON_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
        <Field label={tr("Quién la entregó en bodega")} htmlFor="r-by">
          <Input id="r-by" value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} />
        </Field>
        <Field label={reason === "otro" ? "Notas (obligatorias)" : "Notas"} htmlFor="r-notes">
          <Textarea id="r-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
