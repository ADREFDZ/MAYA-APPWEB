"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { DocColumn, DocColumns, Badge, Button, ButtonLink, buttonClasses, Checkbox, DataTable, Dialog, DocField, DocSub, Field, Input, MenuItem, MenuSeparator, MoreMenu, Notice, NoticeStack, PageHeader, Select, SlabStrip, Textarea, Timeline, Totals, cn, useToast, type DataColumn, type TimelineItem } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { releaseCheck, type CreditStatus } from "@/lib/erp/credit";
import { useRealtime } from "@/lib/realtime";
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
/** Tarjeta del documento (mismo molde que el pedido). */
const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";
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
  credit = null,
  canAuthorizeHold = false,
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
  /** Crédito y candado del cliente (ADR-132). */
  credit?: CreditStatus | null;
  /** Autoriza salidas de clientes con crédito retenido (solo Finanzas). */
  canAuthorizeHold?: boolean;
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
  // Crédito y candado (ADR-132): con crédito, al corriente y dentro del límite sale sin cobrar; vencido no sale.
  const release = inv ? releaseCheck(credit, invBalance) : "ok";
  const aCredito = release === "a_credito";
  const needsAuth = open && !!inv && !d.authorized_at && release !== "ok" && release !== "a_credito";
  // Crédito retenido con saldo: solo Finanzas autoriza.
  const canAuthorizeThis = release === "retenido" ? canAuthorizeHold : canAuthorize;
  const creditCur = credit?.currency ?? cur;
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

  const isSlip = d.status === "entregada";
  const docName = isSlip ? tr("Remisión") : tr("Hoja de surtido");
  const slabCount = lines.filter((l) => l.stock_unit_id).length;
  const canCancelInvoice = !!inv && canCollect && d.status !== "entregada" && Number(inv.paid) <= 0;
  const canReturn = isSlip && canWarehouse && lines.some((l) => !returned[l.id]);

  // Pasos de la entrega (surtir → facturar → cobrar → cargar → recibir), en la franja de «la placa».
  const STEP_DONE = [
    true,
    d.status !== "por_surtir",
    !!inv || isSlip,
    (!!inv && (invBalance <= 0.005 || aCredito)) || isSlip || !!d.authorized_at,
    isSlip,
    actSigned,
  ];
  const steps = [tr("Hoja de surtido"), tr("Surtida"), tr("Facturada"), credit?.has_credit ? tr("Cobrada o a crédito") : tr("Saldo cobrado"), tr("Salió"), tr("Recibida")];
  const firstOpen = STEP_DONE.findIndex((x) => !x);
  const current = firstOpen < 0 ? steps.length : firstOpen;

  /** El botón negro: lo que sigue con esta entrega, si quien ve puede hacerlo. */
  const primary = (() => {
    if (d.status === "cancelada") return null;
    if (d.status === "por_surtir") return canWarehouse ? <Button disabled={pending} onClick={() => run(() => prepareDelivery(d.id), tr("Marcada como surtida"))}>{tr("Marcar como surtida")}</Button> : null;
    if (open && missingInvoice) return canCollect && statementRow ? <Button onClick={() => setDialog("invoice")}>{tr("Registrar factura")}</Button> : null;
    if (open && needsAuth) {
      if (canCollect && o) return <ButtonLink href={`/erp/accounting/cobros/nuevo?cliente=${o.account_id}`}>{tr("Registrar cobro")}</ButtonLink>;
      return canAuthorizeThis ? <Button onClick={() => setDialog("authorize")}>{tr("Autorizar salida")}</Button> : null;
    }
    if (open && missingPhoto) return canWarehouse ? <ButtonLink href="#fotos">{tr("Tomar foto de la carga")}</ButtonLink> : null;
    if (open) return canWarehouse ? <Button disabled={pending} onClick={() => setDialog("confirm")}>{tr("Confirmar salida")}</Button> : null;
    if (isSlip && !actSigned && canAct) return <ButtonLink href="#acta">{tr("Acta de entrega")}</ButtonLink>;
    return null;
  })();
  const hasMenu = canReturn || canCancelInvoice || (open && canCancel) || (needsAuth && canAuthorizeThis && canCollect);

  const activity = (() => {
    const ev: (TimelineItem & { t: number })[] = [];
    const at = (x: string) => Date.parse(x.length === 10 ? `${x}T12:00:00` : x);
    const when = (x: string) => (x.length === 10 ? fmtDate(x) : whenFmt.format(new Date(x)));
    const push = (date: string, it: Omit<TimelineItem, "when">) => ev.push({ ...it, when: when(date), t: at(date) });
    push(d.created_at, { key: "new", icon: "document", title: tr("Hoja de surtido pedida"), sub: d.created_by ? name(d.created_by) : undefined });
    if (d.prepared_at) push(d.prepared_at, { key: "prep", icon: "stock", tone: "info", title: tr("Surtida por Almacén"), sub: d.prepared_by ? name(d.prepared_by) : undefined });
    if (inv) push(inv.cfdi_date, { key: "inv", icon: "invoice", tone: "info", title: tr("Factura registrada"), sub: `${inv.payment_method} · ${shortUuid(inv.cfdi_uuid)} · ${money(inv.total, cur)}` });
    if (d.authorized_at) push(d.authorized_at, { key: "auth", icon: "shield", tone: "warning", title: tr("Salida autorizada"), sub: [d.authorized_by ? name(d.authorized_by) : null, d.balance_at_release !== null ? tr("Saldo {amount}", { amount: money(d.balance_at_release, cur) }) : null, d.authorization_note].filter(Boolean).join(" · ") });
    if (d.delivered_on) push(d.delivered_on, { key: "out", icon: "ship", tone: "ok", title: tr("Salió el material"), sub: [d.received_by_name ? tr("Recibió {name}", { name: d.received_by_name }) : null, [d.vehicle, d.driver].filter(Boolean).join(" · ") || null, d.delivered_by ? tr("Confirmó {name}", { name: name(d.delivered_by) }) : null].filter(Boolean).join("\n") });
    if (act?.signed_at) push(act.signed_at, { key: "act", icon: "document", tone: "ok", title: tr("Acta de entrega firmada"), sub: act.signed_name ? tr("Firmó {name}", { name: act.signed_name }) : undefined });
    for (const r of Object.values(returned)) if (r.sales_returns) push(r.sales_returns.returned_on, { key: `ret-${r.sales_returns.folio}-${r.delivery_line_id}`, icon: "transfer", tone: "warning", title: tr("Devolución {folio}", { folio: r.sales_returns.folio }), sub: [tl(RETURN_REASON_LABEL[r.sales_returns.reason]) ?? r.sales_returns.reason, tl(RETURN_CONDITION_LABEL[r.condition_status]) ?? r.condition_status].join(" · ") });
    if (d.cancelled_at) push(d.cancelled_at, { key: "cancel", icon: "document", tone: "danger", title: tr("Hoja cancelada"), sub: d.cancel_reason ?? undefined });
    // Una devolución con varias placas aparece una sola vez.
    const seen = new Set<string>();
    return ev
      .sort((a, b) => b.t - a.t)
      .filter((e) => {
        const k = typeof e.title === "string" ? e.title : e.key;
        if (e.key.startsWith("ret-") && seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .map((e) => {
        const it: TimelineItem & { t?: number } = { ...e };
        delete it.t;
        return it;
      });
  })();

  const columns: DataColumn<DeliveryLine>[] = [
    {
      key: "producto",
      header: tr("Placa"),
      card: "title",
      cell: (l) => {
        const s = l.stock_unit_id ? slabs[l.stock_unit_id] : null;
        return (
          <span className="block min-w-0">
            <span className="block truncate font-medium text-(--ink)">{l.sales_order_lines?.description ?? "—"}</span>
            <span className="block truncate text-xs font-normal text-(--ink-muted)">{[s?.serial, s?.barcode, l.sales_order_lines?.products?.sku].filter(Boolean).join(" · ")}</span>
          </span>
        );
      },
    },
    { key: "bloque", header: tr("Bloque · bundle"), card: "sub", cell: (l) => { const s = l.stock_unit_id ? slabs[l.stock_unit_id] : null; return [s?.block, s?.bundle].filter(Boolean).join(" · ") || "—"; } },
    { key: "ubicacion", header: tr("Ubicación"), card: "meta", className: "whitespace-nowrap", cell: (l) => { const s = l.stock_unit_id ? slabs[l.stock_unit_id] : null; return [s?.warehouse_code, s?.location_code].filter(Boolean).join(" · ") || "—"; } },
    { key: "medidas", header: tr("Medidas"), align: "right", className: "whitespace-nowrap", cell: (l) => { const s = l.stock_unit_id ? slabs[l.stock_unit_id] : null; return s ? formatDims(s.length_cm, s.width_cm) : "—"; } },
    { key: "cantidad", header: tr("Cantidad"), align: "right", card: "amount", className: "whitespace-nowrap", cell: (l) => formatQty(l.qty, l.unit_code) },
    ...(isSlip
      ? [{
          key: "devolucion",
          header: tr("Devolución"),
          card: "status" as const,
          cell: (l: DeliveryLine) =>
            returned[l.id] ? (
              <span title={returned[l.id].sales_returns?.notes ?? undefined}>
                <Badge tone="warning">{tr("Devuelta {folio}", { folio: returned[l.id].sales_returns?.folio ?? "" })}</Badge>
              </span>
            ) : (
              <span className="text-(--ink-muted)">—</span>
            ),
        }]
      : []),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/erp/sales/remisiones", label: tr("Remisiones") }}
        title={<>{docName} <span className="tabular-nums">{d.folio}</span></>}
        status={<Badge tone={DELIVERY_STATUS_TONE[d.status]}>{tl(DELIVERY_STATUS_LABEL[d.status])}</Badge>}
        lead={
          <>
            {[o?.project_name, customer].filter(Boolean).join(" · ")}
            {" · "}
            {tr("pedido")}{" "}
            <Link href={`/erp/sales/pedidos/${d.order_id}`} className="font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)">{o?.folio}</Link>
            {d.warehouses?.code && <> · {d.warehouses.code}</>}
          </>
        }
        actions={
          <>
            <a href={`/imprimir/remision/${d.id}`} target="_blank" rel="noreferrer" className={buttonClasses({ variant: "secondary" })}>
              <Icon name="print" className="size-4" />
              {tr("Imprimir")}
            </a>
            {hasMenu && (
              <MoreMenu label={tr("Más acciones de la entrega")}>
                {() => (
                  <>
                    {needsAuth && canAuthorizeThis && canCollect && <MenuItem onClick={() => setDialog("authorize")}>{tr("Autorizar salida")}</MenuItem>}
                    {canReturn && <MenuItem onClick={() => setDialog("return")}>{tr("Registrar devolución")}</MenuItem>}
                    {canCancelInvoice && <MenuItem onClick={() => setDialog("cancelInvoice")}>{tr("Cancelar factura")}</MenuItem>}
                    {open && canCancel && (
                      <>
                        <MenuSeparator />
                        <MenuItem tone="danger" onClick={() => setDialog("cancel")}>{tr("Cancelar hoja")}</MenuItem>
                      </>
                    )}
                  </>
                )}
              </MoreMenu>
            )}
            {primary && <div className="max-sm:order-first max-sm:w-full max-sm:[&>*]:w-full">{primary}</div>}
          </>
        }
      />

      {d.status !== "cancelada" && <SlabStrip steps={steps} current={current} label={current >= steps.length ? tr("Entregada y recibida") : `${tr("Paso")} ${current + 1}/${steps.length} · ${steps[current]}`} />}

      <NoticeStack max={1}>
        {d.status === "cancelada" && (
          <Notice tone="danger" title={tr("Hoja cancelada")}>
            {d.cancel_reason ?? tr("Las placas siguen asignadas al pedido.")}
          </Notice>
        )}
        {missingInvoice && (
          <Notice tone="warning" title={tr("Falta la factura de esta entrega")}>
            {d.status === "por_surtir" ? tr("Se factura antes de cargar. Primero Almacén la marca como surtida.") : tr("Se factura antes de cargar.")}
          </Notice>
        )}
        {needsAuth && release === "vencido" && credit && (
          <Notice tone="danger" title={credit.max_late ? tr("Cliente con saldo vencido: {amount} con {n} días de atraso", { amount: money(credit.overdue, creditCur), n: credit.max_late }) : tr("Cliente con saldo vencido: {amount}", { amount: money(credit.overdue, creditCur) })}>
            {tr("Sus días de gracia son {n}. Para que salga, Cobranza cobra lo vencido o Gerencia o Cobranza autoriza la salida con un motivo.", { n: credit.hold_days })}
          </Notice>
        )}
        {needsAuth && release === "retenido" && credit && (
          <Notice tone="danger" title={tr("Crédito retenido por Finanzas")}>
            {credit.lock_note ? `«${credit.lock_note.trim().replace(/[.]$/, "")}». ` : ""}{tr("Solo sale pagada o con autorización de Finanzas.")}
          </Notice>
        )}
        {needsAuth && release === "excedido" && credit && (
          <Notice tone="warning" title={tr("Esta factura pasa el crédito por {amount}", { amount: money(-(credit.available ?? 0), creditCur) })}>
            {tr("Usado {used} contra un límite de {limit}. Se cobra una parte o Gerencia o Cobranza autoriza la salida.", { used: money(credit.used, creditCur), limit: money(credit.limit, creditCur) })}
          </Notice>
        )}
        {needsAuth && release === "contado" && (
          <Notice tone="warning" title={tr("Falta cobrar {amount}", { amount: money(invBalance, cur) })}>
            {tr("Para que salga el material, se cobra el saldo de la factura o Gerencia o Cobranza autoriza la salida.")}
          </Notice>
        )}
        {open && aCredito && !d.authorized_at && credit && (
          <Notice tone="ok" title={tr("Sale a crédito: saldo de {amount} a {n} días", { amount: money(invBalance, cur), n: credit.days })}>
            {tr("Crédito disponible con esta factura: {available} de {limit}.", { available: money(credit.available ?? 0, creditCur), limit: money(credit.limit, creditCur) })}
          </Notice>
        )}
        {open && !missingInvoice && !needsAuth && missingPhoto && (
          <Notice tone="warning" title={tr("Falta la foto de la carga")}>
            {tr("Almacén toma al menos una foto de las placas y el vehículo antes de confirmar la salida.")}
          </Notice>
        )}
        {isSlip && !actSigned && (
          <Notice tone="info" title={tr("Falta el acta firmada")}>
            {tr("Quien recibe revisa cada placa y firma, en persona o por enlace.")}
          </Notice>
        )}
        {stale && (
          <Notice tone="info" title={tr("Otra persona actualizó esta hoja")} onDismiss={() => setStale(false)}>
            {tr("Ya ves la versión más reciente.")}
          </Notice>
        )}
      </NoticeStack>

      <DocColumns>
        <DocColumn>
          <section className={cn(CARD, "max-lg:order-1")}>
            <h2 className="px-5 pb-1 pt-4 text-base font-medium text-(--ink)">{tr("Datos de la entrega")}</h2>
            <dl className="grid gap-x-8 gap-y-5 px-5 pb-5 pt-3 sm:grid-cols-2">
              <DocField label={tr("Cliente")}>
                {customer}
                <DocSub>{o?.customer_po ? tr("OC del cliente {po}", { po: o.customer_po }) : null}</DocSub>
              </DocField>
              <DocField label={tr("Entrega")}>
                {tl(FULFILLMENT_LABEL[d.fulfillment_type])}
                <DocSub>{d.fulfillment_type === "recoge" ? tr("Recoge en bodega") : (d.ship_to ?? null)}</DocSub>
                <DocSub>{d.requested_date ? tr("Fecha solicitada {date}", { date: fmtDate(d.requested_date) }) : null}</DocSub>
              </DocField>
              {isSlip && (
                <DocField label={tr("Salida")}>
                  {d.delivered_on ? fmtDate(d.delivered_on) : "—"}
                  <DocSub>{[d.received_by_name ? tr("Recibió {name}", { name: d.received_by_name }) : null, [d.vehicle, d.driver].filter(Boolean).join(" · ") || null].filter(Boolean).join("\n") || null}</DocSub>
                </DocField>
              )}
              {(d.notes || d.delivery_notes) && (
                <DocField label={tr("Notas")}>
                  <span className="whitespace-pre-line text-table font-normal">{[d.notes, d.delivery_notes].filter(Boolean).join("\n")}</span>
                </DocField>
              )}
            </dl>
          </section>

          <div className="min-w-0 space-y-5 max-lg:order-3">
            <section className={CARD}>
              <header className="flex flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-4">
                <h2 className="text-base font-medium text-(--ink)">{tr("Placas")}</h2>
                <span className="text-xs text-(--ink-muted)">{slabCount === 1 ? tr("1 placa") : tr("{n} placas", { n: slabCount })}{totalM2 ? ` · ${formatQty(totalM2, "M2")}` : ""}</span>
              </header>
              <div className="px-3 pb-3 md:px-0 md:pb-0">
                <DataTable rows={lines} columns={columns} rowKey={(l) => l.id} className="md:[&>div]:rounded-none md:[&>div]:border-x-0 md:[&>div]:border-b-0 md:[&>div]:shadow-none" />
              </div>
            </section>

            {/* Fotos de la carga: Almacén toma al menos una antes de confirmar la salida */}
            {d.status !== "cancelada" && (
              <section id="fotos" className={cn(CARD, "scroll-mt-24 space-y-3 px-5 pb-5 pt-4")}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-medium text-(--ink)">{tr("Fotos de la carga")}</h2>
                    <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("Las placas y el vehículo cargado. Si el cliente reclama después, es la prueba de cómo salió el material.")}</p>
                  </div>
                  {missingPhoto && <Badge tone="warning">{tr("Falta al menos una")}</Badge>}
                </div>
                <DeliveryPhotos deliveryId={d.id} kind="carga" photos={cargaPhotos} canAdd={canWarehouse && !actSigned} canRemove={canWarehouse && open} onOwnChange={markOwn} />
              </section>
            )}

            {isSlip && (
              <div id="acta" className="scroll-mt-24">
                <ActCard deliveryId={d.id} folio={d.folio} act={act} draftLines={actLines} photos={photos.filter((p) => p.kind === "acta")} canManage={canAct} onOwnChange={markOwn} />
              </div>
            )}
          </div>
        </DocColumn>
        <DocColumn>
          {/* Resumen: la factura de esta entrega y lo que falta cobrar antes de cargar */}
          <aside className={cn(CARD, "p-5 max-lg:order-2")}>
            <h2 className="mb-4 text-base font-medium text-(--ink)">{tr("Resumen")}</h2>
            <Totals
              rows={[
                { key: "slabs", label: tr("Placas"), value: totalM2 ? `${slabCount} · ${formatQty(totalM2, "M2")}` : String(slabCount) },
                ...(inv
                  ? [
                      { key: "inv", label: `${tr("Factura")} ${inv.payment_method}`, value: shortUuid(inv.cfdi_uuid), kind: "muted" as const },
                      { key: "tot", label: `${tr("Total")} ${cur}`, value: money(inv.total, cur), kind: "total" as const },
                      ...(Number(inv.advance_applied) > 0 ? [{ key: "adv", label: tr("Anticipo aplicado"), value: money(inv.advance_applied, cur), kind: "ok" as const }] : []),
                      ...(Number(inv.paid) > 0 ? [{ key: "paid", label: tr("Cobrado"), value: money(inv.paid, cur), kind: "ok" as const }] : []),
                      { key: "bal", label: tr("Saldo de la factura"), value: money(invBalance, cur) },
                    ]
                  : [
                      ...(statementRow ? [{ key: "val", label: `${tr("Valor de la entrega")} ${cur}`, value: money(statementRow.total, cur), kind: "total" as const }] : []),
                      { key: "obal", label: tr("Saldo del pedido"), value: money(balance, cur) },
                    ]),
              ]}
              meter={inv && Number(inv.total) > 0 ? { pct: ((Number(inv.total) - invBalance) / Number(inv.total)) * 100, label: tr("Cobrado"), hint: invBalance <= 0.005 ? tr("Factura pagada: puede cargarse.") : d.authorized_at ? tr("Salida autorizada con saldo.") : aCredito ? tr("Sale a crédito.") : tr("El saldo se cobra antes de cargar.") } : undefined}
            />
          </aside>

          <aside className={cn(CARD, "p-5 max-lg:order-4")}>
            <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Actividad")}</h2>
            <Timeline items={activity} moreLabel={tr("Ver todo ({n})", { n: activity.length })} lessLabel={tr("Ver menos")} empty={tr("Sin actividad todavía.")} />
          </aside>
        </DocColumn>
      </DocColumns>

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
        <TextDialog title={tr("Autorizar salida")} description={release === "vencido" && credit ? tr("El cliente tiene {amount} vencido. Queda registrado con tu nombre.", { amount: money(credit.overdue, creditCur) }) : tr("Saldo por cobrar: {amount}. Queda registrado con tu nombre.", { amount: money(inv ? invBalance : balance, cur) })} label={tr("Motivo")} pending={pending} confirm={tr("Autorizar")} onClose={() => setDialog(null)} onSave={(t) => run(() => authorizeDelivery(d.id, t), tr("Salida autorizada"))} />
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
