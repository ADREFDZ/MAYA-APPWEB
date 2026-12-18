"use client";

import Link from "next/link";
import { DocNextStep } from "@/components/crm/agenda/doc-next-step";
import { DocColumn, DocColumns, DocField, DocSub, MenuItem, MenuSeparator, MoreMenu, Notice, NoticeStack, PageHeader, SlabStrip, Thumb, Timeline, Totals, ButtonLink, buttonClasses, type TimelineItem } from "@/components/ui";
import { CreditNotice } from "@/components/erp/credit-ui";
import type { CreditStatus } from "@/lib/erp/credit";
import { productImageUrl } from "@/lib/erp/product-image";
import { Icon } from "@/components/layout/icons";
import { ORDER_STEPS, nextStep, orderStep, progressFrom } from "@/lib/erp/order-progress";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, Dialog, Field, Input, Select, Textarea, cn, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { formatDims, formatQty } from "@/lib/erp/inventory";
import { money } from "../../shared";
import { addOrderNote, addPayment, allocateUnits, cancelOrder, deallocateUnits, extendOrderHold, updateOrder, updateOrderLine, voidPayment } from "../../orders-actions";
import { closeOrder, createDelivery } from "../../deliveries-actions";
import { DELIVERY_STATUS_LABEL, type DeliveryStatus } from "../../deliveries-shared";
import { registerInvoice } from "../../invoices-actions";
import { DeliveriesCard, InvoiceDialog } from "../../invoice-ui";
import { SelectionCard } from "../../selection-ui";
import { NoticeCard } from "../../notice-ui";
import type { ReadyNotice } from "../../notice-shared";
import type { SelectionSheet } from "../../selection-shared";
import { shortUuid, type Statement, type StatementRow } from "../../invoices-shared";
import {
  FULFILLMENT_LABEL,
  ORDER_STATUS_LABEL,
  ORDER_STATUS_TONE,
  PAYMENT_METHOD_LABEL,
  PROJECT_TYPE_LABEL,
  SEGMENT_LABEL,
  orderBalance,
  type Allocation,
  type FulfillmentType,
  type OrderLine,
  type OrderNote,
  type OrderRow,
  type Payment,
} from "../../orders-shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { dateFormat } from "@/lib/i18n/format";

export type AllocatedSlab = {
  id: string;
  serial: string;
  barcode: string | null;
  block: string | null;
  bundle: string | null;
  supplier_ref: string | null;
  length_cm: number | null;
  width_cm: number | null;
  qty_on_hand: number;
  warehouse_code: string | null;
  location_code: string | null;
  status: string;
};
type Candidate = AllocatedSlab & { hold_customer: string | null };
export type OrderDelivery = {
  id: string;
  folio: string;
  status: DeliveryStatus;
  created_at: string;
  delivered_on: string | null;
  authorized_at: string | null;
  sales_delivery_lines: { order_line_id: string; stock_unit_id: string | null; qty: number }[];
};

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
const dateFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" });
const noteFmt = dateFormat({ day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
const fmtDate = (d: string) => dateFmt.format(new Date(d.length === 10 ? `${d}T12:00:00` : d));
const dayFmt = dateFormat({ day: "2-digit", month: "short", timeZone: "America/Mexico_City" });
const fmtDay = (d: string) => dayFmt.format(new Date(d.length === 10 ? `${d}T12:00:00` : d));
/** Columnas de «Material»: concepto, cantidad, precio, importe y menú. Si la tarjeta es angosta (celular o menú abierto), concepto y menú, con las cifras debajo. */
const LINE_GRID = "grid-cols-[minmax(0,1fr)_2.5rem] gap-x-4 @3xl:grid-cols-[minmax(0,1fr)_7rem_7.5rem_8rem_2.5rem]";
/** Días de `from` a `to` (fechas AAAA-MM-DD); negativo si `to` ya pasó. */
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type Head = {
  fulfillment_type: FulfillmentType;
  warehouse_id: string;
  contact_id: string;
  secondary_owner_id: string;
  payment_terms_code: string;
  end_use_segment: string;
  project_type: string;
  exchange_rate: string;
  project_name: string;
  customer_po: string;
  ship_to: string;
  requested_date: string;
  notes: string;
};
const headOf = (o: OrderRow): Head => ({
  fulfillment_type: o.fulfillment_type,
  warehouse_id: o.warehouse_id ?? "",
  contact_id: o.contact_id ?? "",
  secondary_owner_id: o.secondary_owner_id ?? "",
  payment_terms_code: o.payment_terms_code ?? "",
  end_use_segment: o.end_use_segment ?? "",
  project_type: o.project_type,
  exchange_rate: o.exchange_rate ? String(Number(o.exchange_rate)) : "",
  project_name: o.project_name ?? "",
  customer_po: o.customer_po ?? "",
  ship_to: o.ship_to ?? "",
  requested_date: o.requested_date ?? "",
  notes: o.notes ?? "",
});

/**
 * Pedido de venta con la distribución de vSaleOrder de SPS: título «Tipo Pedido# N Obra @ Ubicación», datos del
 * cliente y vendedores a la izquierda, condiciones y clasificación a la derecha, notas internas como bitácora,
 * botones de documentos, tabla de transacciones y pestañas Líneas / Inventario.
 */
export function OrderView({
  credit = null,
  order,
  lines,
  allocations,
  slabs,
  payments,
  notes,
  deliveries,
  warehouses,
  contacts,
  terms,
  people,
  sellers,
  discountMax,
  userId,
  topic,
  canEdit,
  canExtendHold = false,
  minDepositPct,
  minDepositFromDeal = false,
  canApprove,
  canCollect,
  canDeliver,
  canNote,
  canSeeStock,
  taskTopic,
  tasks,
  banks = [],
  statement = null,
  sheets = [],
  canSelect = false,
  notices = [],
  storageFee = null,
  canNotice = false,
  payInvoice = null,
}: {
  /** Tarjeta «Pendientes» (ADR-119). */
  tasks?: React.ReactNode;
  order: OrderRow;
  /** Crédito y candado del cliente (ADR-132). */
  credit?: CreditStatus | null;
  lines: OrderLine[];
  allocations: Allocation[];
  slabs: Record<string, AllocatedSlab>;
  payments: Payment[];
  notes: OrderNote[];
  deliveries: OrderDelivery[];
  warehouses: { id: string; code: string; name: string; is_active: boolean }[];
  contacts: { id: string; name: string }[];
  terms: { code: string; name: string }[];
  people: Record<string, string>;
  sellers: { id: string; name: string }[];
  discountMax: number;
  userId: string;
  topic: string;
  canEdit: boolean;
  /** Alargar la fecha límite de las placas (vendedor dueño o Gerencia; ADR-066). */
  canExtendHold?: boolean;
  minDepositPct: number;
  /** El % viene del «% Anticipo» del deal (ADR-060). */
  minDepositFromDeal?: boolean;
  canApprove: boolean;
  canCollect: boolean;
  canDeliver: boolean;
  canNote: boolean;
  /** Cuentas bancarias activas: el cobro dice a cuál entró (la póliza toma su cuenta contable). */
  banks?: BankOption[];
  /** Estado de cuenta por entrega (facturas, anticipo aplicado, cobros). */
  statement?: Statement | null;
  /** Hojas de selección del pedido (la más reciente primero). */
  sheets?: SelectionSheet[];
  /** Preparar, enviar y capturar la firma de la hoja de selección. */
  canSelect?: boolean;
  /** Avisos de material disponible (sin los reemplazados). */
  notices?: ReadyNotice[];
  /** Tarifa de almacenaje por m² al día (null = sin definir). */
  storageFee?: number | null;
  /** Preparar, enviar y capturar la firma del aviso de material. */
  canNotice?: boolean;
  /** Abre el cobro de esta factura al entrar (viene de la remisión). */
  payInvoice?: string | null;
  canSeeStock: boolean;
  /** Canal de actividades (Agenda) que puede escuchar quien ve. */
  taskTopic: string;
}) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [head, setHead] = useState<Head>(() => headOf(order));
  const saved = useRef<Head>(headOf(order));
  const lastOwnAction = useRef(0);
  const [showSlabs, setShowSlabs] = useState(false);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [allocFor, setAllocFor] = useState<OrderLine | null>(null);
  const [editLine, setEditLine] = useState<OrderLine | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [paying, setPaying] = useState(false);
  const [invoicing, setInvoicing] = useState<StatementRow | null>(null);
  const [payingInvoice, setPayingInvoice] = useState<StatementRow | null>(() => statement?.rows.find((r) => r.invoice?.id === payInvoice && r.invoice.balance > 0.005) ?? null);
  const [voiding, setVoiding] = useState<Payment | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [closing, setClosing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [stale, setStale] = useState(false);
  const [extending, setExtending] = useState(false);

  const open = !["cerrado", "cancelado"].includes(order.status);
  const editable = canEdit && open;
  const cur = order.currency_code;
  const balance = orderBalance(order);
  const customer = order.accounts?.trade_name || order.accounts?.legal_name || "—";
  const wh = warehouses.find((w) => w.id === order.warehouse_id);
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("Tú") : (people[id] ?? "—"));

  // Datos nuevos del servidor: el encabezado toma la versión más reciente sin pisar lo que se está escribiendo.
  useEffect(() => {
    const fresh = headOf(order);
    setHead((h) => {
      const next = { ...h };
      (Object.keys(fresh) as (keyof Head)[]).forEach((k) => {
        if (h[k] === saved.current[k]) (next as Record<string, string>)[k] = fresh[k];
      });
      return next;
    });
    saved.current = fresh;
  }, [order]);

  // Tiempo real: si otra persona cambia este pedido, se recarga y se avisa con discreción.
  useRealtime<Record<string, unknown>>(
    [topic],
    ({ record }) => {
      if (record?.id !== order.id || pending) return;
      if (Date.now() - lastOwnAction.current > 4000) setStale(true);
      router.refresh();
    },
    { onResync: () => router.refresh() },
  );
  useEffect(() => {
    if (!stale) return;
    const t = setTimeout(() => setStale(false), 6000);
    return () => clearTimeout(t);
  }, [stale]);

  const activeByLine = useMemo(() => {
    const m = new Map<string, Allocation[]>();
    for (const a of allocations) if (a.status === "activa" || a.status === "entregada") m.set(a.order_line_id, [...(m.get(a.order_line_id) ?? []), a]);
    return m;
  }, [allocations]);
  const activeUnits = useMemo(() => new Set(allocations.filter((a) => a.status === "activa" || a.status === "entregada").map((a) => a.stock_unit_id)), [allocations]);
  // Lo que salió con remisión ya no tiene existencia: su cantidad es la de la remisión.
  const deliveredQtyByUnit = new Map(deliveries.filter((d) => d.status === "entregada").flatMap((d) => d.sales_delivery_lines.filter((l) => l.stock_unit_id).map((l) => [l.stock_unit_id as string, Number(l.qty)] as const)));
  const unitQty = (a: Allocation) => (a.status === "entregada" ? (deliveredQtyByUnit.get(a.stock_unit_id) ?? 0) : Number(slabs[a.stock_unit_id]?.qty_on_hand ?? 0));
  const allocatedQty = (lineId: string) => (activeByLine.get(lineId) ?? []).reduce((s, a) => s + unitQty(a), 0);
  const liveDeliveries = deliveries.filter((d) => d.status !== "cancelada");
  const inOpenDelivery = new Set(liveDeliveries.filter((d) => d.status !== "entregada").flatMap((d) => d.sales_delivery_lines.map((l) => l.stock_unit_id).filter(Boolean) as string[]));
  const deliveredByLine = new Map<string, number>();
  const requestedByLine = new Map<string, number>();
  for (const d of liveDeliveries)
    for (const l of d.sales_delivery_lines) {
      requestedByLine.set(l.order_line_id, (requestedByLine.get(l.order_line_id) ?? 0) + Number(l.qty));
      if (d.status === "entregada") deliveredByLine.set(l.order_line_id, (deliveredByLine.get(l.order_line_id) ?? 0) + Number(l.qty));
    }
  const canPick = open && (editable || canDeliver);
  // Fecha límite de las placas mientras el pedido está por confirmar (ADR-066).
  const heldSlabs = allocations.filter((a) => a.status === "activa").length;
  const holdDays = order.hold_until ? daysBetween(today(), order.hold_until) : null;

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string, after?: () => void) =>
    start(async () => {
      lastOwnAction.current = Date.now();
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? tr("No se pudo."));
      toast.ok(okMsg);
      after?.();
      router.refresh();
    });

  /** Guarda un solo campo (optimista; si falla, regresa al valor guardado). */
  const saveField = <K extends keyof Head>(k: K, value: string) => {
    if (value === saved.current[k]) return;
    const prev = saved.current[k];
    start(async () => {
      lastOwnAction.current = Date.now();
      const v = value.trim() === "" ? null : value;
      const r = await updateOrder(order.id, { [k]: k === "exchange_rate" && v ? Number(v) : v });
      if (!r.ok) {
        toast.error(r.error);
        setHead((h) => ({ ...h, [k]: prev }));
        return;
      }
      saved.current = { ...saved.current, [k]: value };
      router.refresh();
    });
  };
  const bind = (k: keyof Head) => ({
    value: head[k],
    disabled: !editable,
    onChange: (e: { target: { value: string } }) => setHead((h) => ({ ...h, [k]: e.target.value })),
    onBlur: () => saveField(k, head[k]),
  });
  const bindSelect = (k: keyof Head) => ({
    value: head[k],
    disabled: !editable,
    onChange: (e: { target: { value: string } }) => {
      setHead((h) => ({ ...h, [k]: e.target.value }));
      saveField(k, e.target.value);
    },
  });

  const selectedIds = [...selected];

  // Avance y próximo paso: lo mismo que la lista de pedidos (ADR-093), con los datos de esta pantalla.
  const progress = progressFrom(sheets, deliveries, Boolean(statement?.rows.some((r) => r.invoice)));
  const step = orderStep(order.status, progress);
  const next = nextStep(order.status, progress, balance);
  const steps = ORDER_STEPS.map((x) => tr(x));
  const paid = Number(order.paid_total);
  const minDeposit = Math.round(Number(order.total) * minDepositPct) / 100;
  const paidPct = Number(order.total) > 0 ? (paid / Number(order.total)) * 100 : 0;
  const owedInvoice = statement?.rows.find((r) => r.invoice && r.invoice.balance > 0.005) ?? null;
  const openDelivery = liveDeliveries.find((d) => d.status === "por_surtir" || d.status === "surtida");
  const readyDelivery = liveDeliveries.find((d) => d.status === "surtida");
  const canCancel = editable && !liveDeliveries.some((d) => d.status === "entregada");

  /** El botón negro: hace (o lleva a) el próximo paso, si quien ve puede hacerlo. */
  const primary = (() => {
    if (!next || !open) return null;
    const label = tr(next);
    switch (next) {
      case "Cobrar anticipo":
        return canCollect ? <Button onClick={() => setPaying(true)}>{tr("Registrar anticipo")}</Button> : null;
      case "Enviar hoja de selección":
      case "Recordar firma de la selección":
        return canSelect ? <ButtonLink href="#seleccion">{label}</ButtonLink> : null;
      case "Preparar hoja de surtido":
        return canPick ? <Button onClick={() => setPicking(true)}>{label}</Button> : null;
      case "Surtir la remisión":
        return openDelivery && (canDeliver || editable) ? <ButtonLink href={`/erp/sales/remisiones/${openDelivery.id}`}>{label}</ButtonLink> : null;
      case "Facturar la entrega":
        return canCollect ? <ButtonLink href="#estado-de-cuenta">{label}</ButtonLink> : null;
      case "Cobrar saldo antes de cargar":
      case "Cobrar saldo":
        if (!canCollect) return null;
        return owedInvoice ? <Button onClick={() => setPayingInvoice(owedInvoice)}>{label}</Button> : <Button onClick={() => setPaying(true)}>{label}</Button>;
      case "Entregar":
        return readyDelivery && (canDeliver || editable) ? <ButtonLink href={`/erp/sales/remisiones/${readyDelivery.id}`}>{label}</ButtonLink> : null;
      case "Cerrar pedido":
        return editable ? <Button onClick={() => setClosing(true)}>{label}</Button> : null;
    }
  })();

  const contactName = contacts.find((c) => c.id === order.contact_id)?.name ?? null;
  const termsName = terms.find((t) => t.code === order.payment_terms_code)?.name ?? null;
  const hasMenu = (canCollect && open && order.status !== "por_confirmar") || canPick || Boolean(order.deals) || editable;

  // Actividad del pedido, lo más reciente arriba (sustituye la tabla de transacciones de SPS).
  const activity = (() => {
    const at = (d: string) => Date.parse(d.length === 10 ? `${d}T12:00:00` : d);
    const when = (d: string) => (d.length === 10 ? fmtDay(d) : noteFmt.format(new Date(d)));
    const ev: (TimelineItem & { t: number })[] = [];
    const push = (date: string, it: TimelineItem) => ev.push({ ...it, when: when(date), t: at(date) });
    push(order.created_at, {
      key: "created",
      icon: "document",
      title: order.quotes ? tr("Pedido creado desde la cotización {folio}", { folio: order.quotes.folio }) : tr("Pedido creado"),
      sub: order.created_by ? name(order.created_by) : undefined,
      when: "",
    });
    if (order.confirmed_at) push(order.confirmed_at, { key: "confirmed", icon: "bolt", tone: "ok", title: tr("Pedido confirmado"), sub: tr("Se cobró el anticipo mínimo."), when: "" });
    if (order.cancelled_at) push(order.cancelled_at, { key: "cancelled", icon: "document", tone: "danger", title: tr("Pedido cancelado"), sub: order.cancel_reason ?? undefined, when: "" });
    for (const x of payments) {
      const voided = x.status === "anulado";
      push(x.received_on, {
        key: `pay-${x.id}`,
        icon: "finance",
        tone: voided ? "neutral" : "ok",
        struck: voided,
        title: `${x.invoice_id ? tr("Cobro") : tr("Anticipo")} ${x.folio} · ${money(x.amount, x.currency_code)}`,
        sub: [
          [tl(PAYMENT_METHOD_LABEL[x.method]) ?? x.method, x.reference, x.deposit_to].filter(Boolean).join(" · "),
          voided ? tr("Anulado{date}{reason}", { date: x.voided_on ? ` ${fmtDay(x.voided_on)}` : "", reason: x.void_reason ? ` · ${x.void_reason}` : "" }) : tr("Registró {name}", { name: name(x.created_by) }),
        ].filter(Boolean).join("\n"),
        action: canCollect && !voided ? <Button size="sm" variant="ghost" className="-ml-3 h-7" onClick={() => setVoiding(x)}>{tr("Anular")}</Button> : undefined,
        when: "",
      });
    }
    for (const d of deliveries) {
      const n = d.sales_delivery_lines.filter((l) => l.stock_unit_id).length;
      push(d.created_at, {
        key: `del-${d.id}`,
        icon: "ship",
        struck: d.status === "cancelada",
        title: <Link href={`/erp/sales/remisiones/${d.id}`} className="hover:underline">{tr("Hoja de surtido {folio}", { folio: d.folio })}</Link>,
        sub: d.status === "cancelada" ? tl(DELIVERY_STATUS_LABEL.cancelada) : n === 1 ? tr("1 placa") : tr("{n} placas", { n }),
        when: "",
      });
      if (d.delivered_on) push(d.delivered_on, { key: `out-${d.id}`, icon: "ship", tone: "ok", title: tr("Remisión {folio} entregada", { folio: d.folio }), sub: d.authorized_at ? tr("Salida con saldo autorizada") : undefined, when: "" });
    }
    for (const sh of sheets) {
      push(sh.created_at, { key: `sel-${sh.id}`, icon: "document", struck: sh.status === "reemplazada", title: tr("Hoja de selección {folio} preparada", { folio: sh.folio }), sub: sh.link_sent_to ? tr("Enlace enviado a {to}", { to: sh.link_sent_to }) : undefined, when: "" });
      if (sh.signed_at) push(sh.signed_at, { key: `sig-${sh.id}`, icon: "document", tone: "ok", title: tr("Hoja de selección {folio} firmada", { folio: sh.folio }), sub: sh.signed_name ? tr("Firmó {name}", { name: sh.signed_name }) : undefined, when: "" });
    }
    for (const r of statement?.rows ?? []) {
      if (r.invoice) push(r.invoice.cfdi_date, { key: `inv-${r.invoice.id}`, icon: "invoice", tone: "info", title: tr("Factura de la entrega {folio}", { folio: r.folio }), sub: `${r.invoice.payment_method} · ${shortUuid(r.invoice.cfdi_uuid)} · ${money(r.invoice.total, cur)}`, when: "" });
    }
    for (const n of notes) push(n.created_at, { key: `note-${n.id}`, icon: "user", tone: "warning", title: n.body, sub: n.created_by ? name(n.created_by) : undefined, when: "" });
    return ev
      .sort((a, b) => b.t - a.t)
      .map((e) => {
        const it: TimelineItem & { t?: number } = { ...e };
        delete it.t;
        return it;
      });
  })();

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/erp/sales/pedidos", label: tr("Pedidos de venta") }}
        title={<>{tr("Pedido")} <span className="tabular-nums">{order.folio}</span></>}
        status={<Badge tone={ORDER_STATUS_TONE[order.status]}>{tl(ORDER_STATUS_LABEL[order.status])}</Badge>}
        lead={
          <>
            {[order.project_name, customer].filter(Boolean).join(" · ")}
            {order.quote_id && order.quotes && (
              <>
                {" · "}
                {tr("creado desde la cotización")}{" "}
                <Link href={`/erp/sales/cotizaciones/${order.quote_id}`} className="font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)">{order.quotes.folio}</Link>
              </>
            )}
          </>
        }
        actions={
          <>
            <a href={`/imprimir/pedido/${order.id}`} target="_blank" rel="noreferrer" className={buttonClasses({ variant: "secondary" })}>
              <Icon name="print" className="size-4" />
              {tr("Imprimir")}
            </a>
            {hasMenu && (
              <MoreMenu label={tr("Más acciones del pedido")}>
                {() => (
                  <>
                    {/* Por confirmar, registrar el anticipo ya es el botón negro. */}
                    {canCollect && open && order.status !== "por_confirmar" && <MenuItem onClick={() => setPaying(true)}>{tr("Registrar cobro")}</MenuItem>}
                    {canPick && <MenuItem onClick={() => setPicking(true)}>{tr("Nueva hoja de surtido")}</MenuItem>}
                    {order.deals && <MenuItem onClick={() => router.push(`/crm/deals?deal=${order.deal_id}`)}>{tr("Ver deal {code}", { code: order.deals.code })}</MenuItem>}
                    {editable && (
                      <>
                        <MenuSeparator />
                        <MenuItem onClick={() => setClosing(true)} disabled={pending}>{tr("Cerrar pedido")}</MenuItem>
                        {canCancel && <MenuItem tone="danger" onClick={() => setCancelling(true)} disabled={pending}>{tr("Cancelar pedido")}</MenuItem>}
                      </>
                    )}
                  </>
                )}
              </MoreMenu>
            )}
            {/* En celular el próximo paso va primero y a todo lo ancho. */}
            {primary && <div className="max-sm:order-first max-sm:w-full max-sm:[&>*]:w-full">{primary}</div>}
          </>
        }
      />

      {step !== null && (
        <SlabStrip
          steps={steps}
          current={order.status === "cerrado" ? steps.length : step}
          label={order.status === "cerrado" ? tr("Pedido cerrado") : `${tr("Paso")} ${step + 1}/${steps.length} · ${steps[step]}`}
        />
      )}

      <NoticeStack max={1}>
        {order.status === "cancelado" && (
          <Notice tone="danger" title={tr("Pedido cancelado")}>
            {order.cancel_reason ? `Motivo: ${order.cancel_reason}` : tr("Ya no se puede surtir ni cobrar.")}
          </Notice>
        )}
        {order.accounts?.sales_lock_note && (
          <Notice tone="danger" title={tr("Ventas bloqueadas para este cliente")}>
            {order.accounts.sales_lock_note}
          </Notice>
        )}
        {credit ? (
          <CreditNotice c={credit} />
        ) : order.accounts?.credit_blocked ? (
          <Notice tone="danger" title={tr("Crédito retenido")}>
            {tr("El cliente tiene el crédito bloqueado. Revisa con Cobranza antes de surtir.")}
          </Notice>
        ) : null}
        {order.status === "por_confirmar" && heldSlabs > 0 && order.hold_until && holdDays !== null && (
          <Notice
            tone={holdDays < 0 ? "danger" : holdDays <= 2 ? "warning" : "info"}
            title={
              holdDays < 0
                ? tr("Venció el apartado de las placas ({date})", { date: fmtDate(order.hold_until) })
                : holdDays === 0
                  ? tr("Las placas vencen hoy")
                  : holdDays === 1
                    ? tr("Las placas vencen mañana")
                    : tr("Placas apartadas hasta el {date}", { date: fmtDate(order.hold_until) })
            }
            progress={holdDays >= 0 ? { value: holdDays, max: Math.max(holdDays, 15), label: holdDays === 1 ? tr("1 día restante") : tr("{n} días restantes", { n: holdDays }) } : undefined}
            action={canExtendHold && open ? <Button size="sm" variant={holdDays <= 2 ? "primary" : "secondary"} onClick={() => setExtending(true)}>{tr("Alargar fecha")}</Button> : undefined}
          >
            {holdDays < 0
              ? tr("{heldSlabs} {asignadas} a este cliente. No se liberan solas: Gerencia decide si se liberan o se alarga la fecha.", { heldSlabs: heldSlabs, asignadas: heldSlabs === 1 ? "placa sigue asignada" : "placas siguen asignadas" })
              : tr("{heldSlabs} {reservadas} para este cliente mientras se cobra el anticipo. Al confirmarse el pedido ya no vencen.", { heldSlabs: heldSlabs, reservadas: heldSlabs === 1 ? "placa queda reservada" : "placas quedan reservadas" })}
          </Notice>
        )}
        {order.status === "por_confirmar" && (
          <Notice
            tone="warning"
            title={paid > 0 ? tr("Falta completar el anticipo para confirmar") : tr("Falta el anticipo para confirmar")}
            progress={{ value: paid, max: minDeposit, label: tr("{amount} de {amount2}", { amount: money(paid, cur), amount2: money(minDeposit, cur) }) }}
            action={canCollect && open && !primary ? <Button size="sm" onClick={() => setPaying(true)}>{tr("Registrar anticipo")}</Button> : undefined}
          >
            {tr("Al cobrar el {pct}%{deal} el pedido se confirma y el deal pasa a Ganada.", { pct: minDepositPct, deal: minDepositFromDeal ? tr(" (del deal)") : "" })}
          </Notice>
        )}
        {order.accounts?.po_required && !order.customer_po && (
          <Notice tone="warning" title={tr("Este cliente pide OC")}>
            {tr("Captura la OC del cliente en los datos del pedido antes de surtir.")}
          </Notice>
        )}
        {order.accounts?.sales_alert_note && (
          <Notice tone="warning" title={tr("Nota del cliente")}>
            {order.accounts.sales_alert_note}
          </Notice>
        )}
        {stale && (
          <Notice tone="info" title={tr("Otra persona actualizó este pedido")} onDismiss={() => setStale(false)}>
            {tr("Ya ves la versión más reciente.")}
          </Notice>
        )}
      </NoticeStack>

      {/* Documento: datos arriba a la izquierda, resumen a la derecha (en celular, justo después de los datos). */}
      <DocColumns>
        <DocColumn>
          <section className="min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card) max-lg:order-1">
            <header className="flex items-center justify-between gap-3 px-5 pb-1 pt-4">
              <h2 className="text-base font-medium text-(--ink)">{tr("Datos del pedido")}</h2>
              {editable && (
                <Button size="sm" variant={editing ? "primary" : "secondary"} onClick={() => setEditing((x) => !x)}>
                  {editing ? tr("Listo") : tr("Editar")}
                </Button>
              )}
            </header>
            {editing ? (
              <div className="grid gap-x-4 gap-y-3 px-5 pb-5 pt-3 sm:grid-cols-2">
                <Field label={tr("Tipo de pedido")} htmlFor="o-type">
                  <Select id="o-type" {...bindSelect("fulfillment_type")}>
                    {(Object.keys(FULFILLMENT_LABEL) as FulfillmentType[]).map((k) => <option key={k} value={k}>{tl(FULFILLMENT_LABEL[k])}</option>)}
                  </Select>
                </Field>
                <Field label={tr("Obra / proyecto (Job Name)")} htmlFor="o-job"><Input id="o-job" maxLength={200} {...bind("project_name")} /></Field>
                {head.fulfillment_type !== "recoge" && (
                  <Field label={tr("Enviar a (dirección)")} htmlFor="o-ship" className="sm:col-span-2"><Textarea id="o-ship" rows={2} maxLength={500} {...bind("ship_to")} /></Field>
                )}
                <Field label={tr("Fecha solicitada")} htmlFor="o-date"><Input id="o-date" type="date" {...bind("requested_date")} /></Field>
                <Field label={tr("Ubicación")} htmlFor="o-wh">
                  <Select id="o-wh" {...bindSelect("warehouse_id")}>
                    <option value="">—</option>
                    {warehouses.filter((w) => w.is_active || w.id === head.warehouse_id).map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
                  </Select>
                </Field>
                <Field label={tr("Contacto")} htmlFor="o-contact">
                  <Select id="o-contact" {...bindSelect("contact_id")}>
                    <option value="">—</option>
                    {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </Select>
                </Field>
                <Field label={tr("Vendedor 2")} htmlFor="o-seller2">
                  <Select id="o-seller2" {...bindSelect("secondary_owner_id")}>
                    <option value="">—</option>
                    {sellers.filter((x) => x.id !== order.owner_id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </Select>
                </Field>
                <Field label={tr("Condiciones de pago")} htmlFor="o-terms">
                  <Select id="o-terms" {...bindSelect("payment_terms_code")}>
                    <option value="">—</option>
                    {terms.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
                  </Select>
                </Field>
                <Field label={tr("OC del cliente")} htmlFor="o-po"><Input id="o-po" maxLength={80} {...bind("customer_po")} /></Field>
                <Field label={tr("Segmento")} htmlFor="o-seg">
                  <Select id="o-seg" {...bindSelect("end_use_segment")}>
                    <option value="">—</option>
                    {Object.entries(SEGMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{tl(v)}</option>)}
                  </Select>
                </Field>
                <Field label={tr("Tipo de proyecto")} htmlFor="o-ptype">
                  <Select id="o-ptype" {...bindSelect("project_type")}>
                    {Object.entries(PROJECT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{tl(v)}</option>)}
                  </Select>
                </Field>
                {cur !== "MXN" && (
                  <Field label={tr("Tipo de cambio")} htmlFor="o-fx"><Input id="o-fx" type="number" inputMode="decimal" min="0" step="0.0001" {...bind("exchange_rate")} /></Field>
                )}
                <Field label={tr("Notas impresas (salen en el documento)")} htmlFor="o-notes" className="sm:col-span-2"><Textarea id="o-notes" rows={3} maxLength={2000} {...bind("notes")} /></Field>
                <p className="text-xs text-(--ink-muted) sm:col-span-2">{tr("Cada campo se guarda al salir de él.")}</p>
              </div>
            ) : (
              <dl className="grid gap-x-8 gap-y-5 px-5 pb-5 pt-3 sm:grid-cols-2">
                <DocField label={order.accounts?.customer_number ? tr("Facturar a · cliente {n}", { n: order.accounts.customer_number }) : tr("Facturar a")}>
                  <Link href={`/erp/lists/clientes/${order.account_id}`} className="hover:underline">{order.accounts?.legal_name ?? customer}</Link>
                  <DocSub>{[order.accounts?.trade_name && order.accounts.trade_name !== order.accounts.legal_name ? order.accounts.trade_name : null, contactName].filter(Boolean).join(" · ") || null}</DocSub>
                </DocField>
                <DocField label={tr("Entrega")}>
                  {tl(FULFILLMENT_LABEL[order.fulfillment_type])}
                  <DocSub>{order.fulfillment_type !== "recoge" ? (order.ship_to ?? tr("Sin dirección de entrega")) : null}</DocSub>
                  <DocSub>{[order.requested_date ? tr("Fecha solicitada {date}", { date: fmtDate(order.requested_date) }) : null, wh ? `${wh.code} · ${wh.name}` : null].filter(Boolean).join(" · ") || null}</DocSub>
                </DocField>
                <DocField label={tr("Vendedor")}>
                  {name(order.owner_id)}
                  <DocSub>{order.secondary_owner_id ? tr("Con {name}", { name: name(order.secondary_owner_id) }) : null}</DocSub>
                  <DocSub>{[tl(PROJECT_TYPE_LABEL[order.project_type]), order.end_use_segment ? tl(SEGMENT_LABEL[order.end_use_segment]) : null].filter(Boolean).join(" · ")}</DocSub>
                </DocField>
                <DocField label={tr("Condiciones")}>
                  {termsName ?? tr("Anticipo {pct}%", { pct: minDepositPct })}
                  <DocSub>{[termsName ? tr("Anticipo {pct}%", { pct: minDepositPct }) : null, order.customer_po ? tr("OC del cliente {po}", { po: order.customer_po }) : null].filter(Boolean).join(" · ") || null}</DocSub>
                  <DocSub>{cur !== "MXN" ? (order.exchange_rate ? `1 ${cur} = ${money(order.exchange_rate, "MXN")}` : tr("Sin tipo de cambio")) : null}</DocSub>
                </DocField>
                {order.notes && (
                  <DocField label={tr("Notas impresas")} className="sm:col-span-2">
                    <span className="whitespace-pre-line text-table font-normal">{order.notes}</span>
                  </DocField>
                )}
              </dl>
            )}
          </section>

          <div className="min-w-0 space-y-5 max-lg:order-3">
            {/* Material: cada concepto con su foto, cantidades y las placas apartadas */}
            <section className="@container rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)">
              <header className="flex flex-wrap items-center justify-between gap-3 px-5 pb-2 pt-4">
                <h2 className="text-base font-medium text-(--ink)">{tr("Material")}</h2>
                <div className="flex flex-wrap items-center gap-2">
                  {editable && selectedIds.length > 0 && (
                    <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => deallocateUnits(selectedIds), tr("{n} placas liberadas", { n: selectedIds.length }), () => setSelected(new Set()))}>
                      {selectedIds.length === 1 ? tr("Liberar 1 placa") : tr("Liberar {n} placas", { n: selectedIds.length })}
                    </Button>
                  )}
                  {activeUnits.size > 0 && (
                    <button type="button" onClick={() => setShowSlabs((x) => !x)} aria-expanded={showSlabs} className="rounded-full px-2.5 py-1 text-xs font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)">
                      {showSlabs ? tr("Ocultar las placas") : activeUnits.size === 1 ? tr("Ver la placa") : tr("Ver las {n} placas", { n: activeUnits.size })}
                    </button>
                  )}
                </div>
              </header>
              <div className={cn(LINE_GRID, "hidden border-b border-(--border-card) px-5 pb-2 text-xs text-(--ink-muted) @3xl:grid")}>
                <span>{tr("Concepto")}</span>
                <span className="text-right">{tr("Cantidad")}</span>
                <span className="text-right">{tr("Precio")}</span>
                <span className="text-right">{tr("Importe")}</span>
                <span />
              </div>
              {lines.length === 0 ? (
                <p className="px-5 pb-5 pt-3 text-table text-(--ink-muted)">{tr("El pedido no tiene conceptos.")}</p>
              ) : (
                <ul className="divide-y divide-(--border-card)">
                  {lines.map((l) => {
                    const act = activeByLine.get(l.id) ?? [];
                    const aq = allocatedQty(l.id);
                    const diff = l.line_kind === "piedra" && act.length > 0 && Math.abs(aq - Number(l.qty)) > 0.005;
                    const deliveredQty = deliveredByLine.get(l.id) ?? 0;
                    const facts = [
                      l.products?.sku ?? null,
                      l.line_kind === "piedra" ? (act.length === 0 ? tr("Sin placas asignadas") : act.length === 1 ? tr("1 placa · {qty}", { qty: formatQty(aq, l.unit_code) }) : tr("{n} placas · {qty}", { n: act.length, qty: formatQty(aq, l.unit_code) })) : null,
                      Number(l.discount_pct) > 0 ? tr("Descuento {pct}%", { pct: Number(l.discount_pct) }) : null,
                      deliveredQty > 0 ? tr("Entregado {qty}", { qty: formatQty(deliveredQty, l.unit_code) }) : null,
                    ].filter(Boolean);
                    const canAllocate = editable && l.line_kind === "piedra" && Boolean(l.product_id) && canSeeStock;
                    return (
                      <li key={l.id} className="px-5 py-3.5">
                        <div className={cn(LINE_GRID, "grid items-center")}>
                          <div className="flex min-w-0 items-start gap-3 @3xl:items-center">
                            <Thumb src={productImageUrl(l.products?.image_path, "sm")} size={48} />
                            <div className="min-w-0">
                              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-table font-medium text-(--ink)">
                                <span className="min-w-0">{l.description}</span>
                                {l.line_kind === "sobre_pedido" && <Badge tone="warning" className="px-2 py-0 text-xs">{tr("Por comprar")}</Badge>}
                              </p>
                              <p className="mt-0.5 text-xs text-(--ink-muted)">{facts.join(" · ")}</p>
                              <p className="mt-1 text-xs tabular-nums text-(--ink-muted) @3xl:hidden">
                                {formatQty(l.qty, l.unit_code)} × {money(l.unit_price, cur)} = <span className="text-table font-medium text-(--ink)">{money(l.line_total, cur)}</span>
                              </p>
                              {l.notes && <p className="mt-0.5 text-xs italic text-(--ink-muted)">{l.notes}</p>}
                            </div>
                          </div>
                          <span className={cn("hidden text-right text-table tabular-nums @3xl:block", diff ? "text-warning" : "text-(--ink)")}>{formatQty(l.qty, l.unit_code)}</span>
                          <span className="hidden text-right text-table tabular-nums text-(--ink) @3xl:block">{money(l.unit_price, cur)}</span>
                          <span className="hidden text-right text-table font-medium tabular-nums text-(--ink) @3xl:block">{money(l.line_total, cur)}</span>
                          <div className="flex justify-end self-start @3xl:self-center">
                            {editable && (
                              <MoreMenu label={tr("Opciones de {name}", { name: l.description })}>
                                {() => (
                                  <>
                                    {canAllocate && <MenuItem onClick={() => setAllocFor(l)}>{tr("Asignar placas")}</MenuItem>}
                                    <MenuItem onClick={() => setEditLine(l)}>{tr("Ajustar cantidad, precio o descuento")}</MenuItem>
                                  </>
                                )}
                              </MoreMenu>
                            )}
                          </div>
                        </div>
                        {diff && (
                          <p className="mt-2 text-xs text-warning">
                            {tr("Las placas suman {a} y la línea dice {b}.", { a: formatQty(aq, l.unit_code), b: formatQty(l.qty, l.unit_code) })}
                            {editable && (
                              <button type="button" className="ml-2 font-medium underline" disabled={pending} onClick={() => run(() => updateOrderLine(l.id, { qty: Math.round(aq * 10000) / 10000 }), tr("Cantidad igualada a las placas"))}>
                                {tr("Igualar a lo asignado")}
                              </button>
                            )}
                          </p>
                        )}
                        {showSlabs && act.length > 0 && (
                          <div className="mt-3">
                            <SlabTable allocations={act} slabs={slabs} unit={l.unit_code} selectable={editable} selected={selected} setSelected={setSelected} />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Entregas: hoja de surtido o remisión, factura, cobro y saldo antes de cargar */}
            {order.status !== "cancelado" && (
              <div id="estado-de-cuenta" className="scroll-mt-24">
                <DeliveriesCard
                  deliveries={deliveries.map((d) => ({ id: d.id, folio: d.folio, status: d.status, created_at: d.created_at, delivered_on: d.delivered_on, authorized_at: d.authorized_at, slabs: d.sales_delivery_lines.filter((x) => x.stock_unit_id).length }))}
                  s={statement}
                  cur={cur}
                  canCollect={canCollect}
                  onNew={canPick ? () => setPicking(true) : undefined}
                  onInvoice={setInvoicing}
                  onCollect={setPayingInvoice}
                />
              </div>
            )}

            {/* Hoja de selección: el cliente firma las placas apartadas antes de facturar */}
            {order.status !== "cancelado" && (
              <div id="seleccion" className="scroll-mt-24">
                <SelectionCard orderId={order.id} sheets={sheets} activeUnitIds={allocations.filter((a) => a.status === "activa").map((a) => a.stock_unit_id)} canManage={canSelect && open} />
              </div>
            )}

            {/* Aviso de material disponible: el cliente firma «Enterado» y corren los días sin costo de almacenaje */}
            {(order.status === "confirmado" || notices.length > 0) && (
              <NoticeCard
                orderId={order.id}
                notices={notices}
                inWarehouse={new Set(allocations.filter((a) => a.status === "activa").map((a) => a.stock_unit_id))}
                fee={storageFee === null ? null : Number(storageFee)}
                currency={cur}
                canManage={canNotice && open}
                canPrepare={order.status === "confirmado"}
              />
            )}

            {tasks}

            {/* Próximo paso (Agenda del deal ligada a este pedido) */}
            {order.deal_id && order.status !== "cancelado" && (
              <DocNextStep
                dealId={order.deal_id}
                dealCode={order.deals?.code}
                doc={{ type: "pedido", id: order.id, label: tr("Pedido {folio}", { folio: order.folio }) }}
                status={order.status}
                today={new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" })}
                canEdit={canEdit}
                realtimeTopic={taskTopic}
              />
            )}
          </div>
        </DocColumn>
        <DocColumn>
          <aside className="min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card) max-lg:order-2">
            <h2 className="mb-4 text-base font-medium text-(--ink)">{tr("Resumen")}</h2>
            <Totals
              rows={[
                { key: "sub", label: tr("Subtotal"), value: money(order.subtotal - order.discount_total, cur) },
                ...(Number(order.discount_total) > 0 ? [{ key: "disc", label: tr("Incluye descuento"), value: `−${money(order.discount_total, cur)}`, kind: "muted" as const }] : []),
                { key: "tax", label: tr("IVA"), value: money(order.tax_total, cur) },
                { key: "total", label: `${tr("Total")} ${cur}`, value: money(order.total, cur), kind: "total" as const },
                ...(cur !== "MXN" && order.exchange_rate ? [{ key: "mxn", label: tr("En pesos"), value: money(Number(order.total) * Number(order.exchange_rate), "MXN"), kind: "muted" as const }] : []),
                ...(paid > 0 ? [{ key: "paid", label: `${tr("Cobrado")} · ${Math.round(paidPct)}%`, value: money(paid, cur), kind: "ok" as const }] : []),
                { key: "bal", label: tr("Saldo"), value: order.status === "cancelado" ? "—" : money(balance, cur) },
                ...(statement && order.status !== "cancelado" && statement.rows.length > 0
                  ? [
                      { key: "inv", label: tr("Facturado"), value: money(statement.invoiced, cur), kind: "muted" as const },
                      { key: "avail", label: tr("Anticipo por aplicar"), value: money(statement.available, cur), kind: "muted" as const },
                      ...(statement.due_before_load > 0.005 ? [{ key: "due", label: tr("Por cobrar antes de cargar"), value: money(statement.due_before_load, cur), kind: "muted" as const }] : []),
                    ]
                  : []),
              ]}
              meter={
                order.status === "cancelado"
                  ? undefined
                  : {
                      pct: paidPct,
                      label: tr("Cobrado"),
                      hint:
                        order.status === "por_confirmar"
                          ? paid >= minDeposit
                            ? tr("Anticipo mínimo cubierto.")
                            : tr("Anticipo mínimo {pct}%: faltan {amount}.", { pct: minDepositPct, amount: money(Math.max(0, minDeposit - paid), cur) })
                          : balance <= 0.004
                            ? tr("Pagado completo.")
                            : tr("El saldo de cada entrega se cobra antes de cargar."),
                    }
              }
            />
          </aside>

          {/* Actividad: lo que pasó con el pedido y las notas internas */}
          <aside className="min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card) max-lg:order-4">
            <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Actividad")}</h2>
            {canNote && (
              <form
                className="mb-3 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (note.trim()) run(() => addOrderNote(order.id, note), tr("Nota agregada"), () => setNote(""));
                }}
              >
                <Input aria-label={tr("Agregar nota interna")} placeholder={tr("Agregar nota interna…")} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className="h-9 text-sm" />
                <Button type="submit" size="sm" variant="secondary" className="h-9" disabled={pending || !note.trim()}>{tr("Agregar")}</Button>
              </form>
            )}
            <Timeline items={activity} moreLabel={tr("Ver todo ({n})", { n: activity.length })} lessLabel={tr("Ver menos")} empty={tr("Sin actividad todavía.")} />
          </aside>
        </DocColumn>
      </DocColumns>

      {allocFor && <AllocateDialog line={allocFor} already={activeUnits} pending={pending} onClose={() => setAllocFor(null)} onSave={(ids) => run(() => allocateUnits(allocFor.id, ids), `${ids.length} placas asignadas`, () => setAllocFor(null))} />}
      {editLine && <LineDialog line={editLine} cur={cur} discountMax={discountMax} canApprove={canApprove} pending={pending} onClose={() => setEditLine(null)} onSave={(v) => run(() => updateOrderLine(editLine.id, v), tr("Línea actualizada"), () => setEditLine(null))} />}
      {invoicing && statement && (
        <InvoiceDialog row={invoicing} cur={cur} available={statement.available} pending={pending} onClose={() => setInvoicing(null)}
          onSave={(v) => run(() => registerInvoice(invoicing.delivery_id, v), tr("Factura registrada: ya se ve el saldo a cobrar antes de cargar"), () => setInvoicing(null))} />
      )}
      {payingInvoice?.invoice && (
        <PaymentDialog cur={cur} balance={payingInvoice.invoice.balance} banks={banks} pending={pending}
          invoice={{ id: payingInvoice.invoice.id, label: `${payingInvoice.folio} · ${shortUuid(payingInvoice.invoice.cfdi_uuid)}` }}
          onClose={() => setPayingInvoice(null)} onSave={(v) => run(() => addPayment(order.id, v), tr("Cobro registrado"), () => setPayingInvoice(null))} />
      )}
      {paying && <PaymentDialog cur={cur} balance={balance} banks={banks} pending={pending} onClose={() => setPaying(false)} onSave={(v) => run(() => addPayment(order.id, v), order.status !== "por_confirmar" ? tr("Anticipo registrado") : paid + Number(v.amount ?? 0) >= minDeposit - 0.005 ? tr("Anticipo registrado: el pedido quedó confirmado") : tr("Anticipo registrado (se confirma al llegar al mínimo)"), () => setPaying(false))} />}
      {voiding && <ReasonDialog title={`Anular anticipo ${voiding.folio}`} description={tr("Queda en el historial con la fecha y el motivo; el saldo vuelve a quedar pendiente.")} withDate pending={pending} onClose={() => setVoiding(null)} onSave={(reason, date) => run(() => voidPayment(voiding.id, reason, date), "Anticipo anulado", () => setVoiding(null))} />}
      {picking && (
        <PickDialog
          lines={lines}
          activeByLine={activeByLine}
          slabs={slabs}
          inOpenDelivery={inOpenDelivery}
          requested={requestedByLine}
          defaultDate={order.requested_date}
          pending={pending}
          onClose={() => setPicking(false)}
          onSave={(v) =>
            start(async () => {
              lastOwnAction.current = Date.now();
              const r = await createDelivery(order.id, v);
              if (!r.ok) return void toast.error(r.error);
              toast.ok(tr("Hoja de surtido creada: Almacén ya la ve"));
              router.push(`/erp/sales/remisiones/${r.data!.id}`);
            })
          }
        />
      )}
      {closing && <ReasonDialog title={tr("Cerrar pedido {folio}", { folio: order.folio })} description={tr("Las placas asignadas que no han salido quedan disponibles. No debe haber hojas de surtido abiertas.")} pending={pending} onClose={() => setClosing(false)} onSave={(reason) => run(() => closeOrder(order.id, reason), tr("Pedido cerrado"), () => setClosing(false))} />}
      {extending && order.hold_until && (
        <ExtendHoldDialog
          current={order.hold_until}
          pending={pending}
          onClose={() => setExtending(false)}
          onSave={(until) => run(() => extendOrderHold(order.id, until), tr("Placas apartadas hasta el {date}", { date: fmtDate(until) }), () => setExtending(false))}
        />
      )}
      {cancelling && <ReasonDialog title={tr("Cancelar pedido {folio}", { folio: order.folio })} description={tr("Las placas regresan al apartado que tenían antes del pedido o quedan disponibles. Si tiene anticipos, Cobranza debe anularlos primero.")} pending={pending} onClose={() => setCancelling(false)} onSave={(reason) => run(() => cancelOrder(order.id, reason), tr("Pedido cancelado"), () => setCancelling(false))} />}
    </div>
  );
}

function SlabTable({ allocations, slabs, unit, selectable, selected, setSelected }: { allocations: Allocation[]; slabs: Record<string, AllocatedSlab>; unit: string; selectable: boolean; selected: Set<string>; setSelected: (fn: (s: Set<string>) => Set<string>) => void }) {
  const tr = useTr(ERP_SALES);
  return (
    <div className="overflow-x-auto rounded-[12px] border border-(--border-card)">
      <table className="w-full min-w-[640px] text-xs">
        <thead className="bg-(--surface-canvas) text-(--ink-muted)">
          <tr className="border-b border-(--border-card)">
            {selectable && <th className="w-8" />}
            <th className="px-3 py-2 text-left font-medium">{tr("Serie")}</th>
            <th className="px-3 py-2 text-left font-medium">{tr("Código")}</th>
            <th className="px-3 py-2 text-left font-medium">{tr("Bloque")}</th>
            <th className="px-3 py-2 text-left font-medium">{tr("Bundle")}</th>
            <th className="px-3 py-2 text-left font-medium">{tr("Núm. proveedor")}</th>
            <th className="px-3 py-2 text-left font-medium">{tr("Ubicación")}</th>
            <th className="px-3 py-2 text-left font-medium">{tr("Rack")}</th>
            <th className="px-3 py-2 text-right font-medium">{tr("Cantidad")}</th>
          </tr>
        </thead>
        <tbody>
          {allocations.map((a) => {
            const s = slabs[a.stock_unit_id];
            return (
              <tr key={a.id} className="hover:bg-(--surface-subtle)">
                {selectable && (
                  <td className="px-3 py-2 text-center">
                    {a.status === "activa" ? <input type="checkbox" aria-label={`Seleccionar ${s?.serial ?? "placa"}`} checked={selected.has(a.id)} onChange={(e) => setSelected((x) => { const n = new Set(x); if (e.target.checked) n.add(a.id); else n.delete(a.id); return n; })} /> : null}
                  </td>
                )}
                <td className="px-3 py-2 font-mono">{s?.serial ?? "—"}{a.status === "entregada" && <span className="ml-1 font-sans text-xs text-(--ink-muted)">entregada</span>}</td>
                <td className="px-3 py-2 font-mono">{s?.barcode ?? ""}</td>
                <td className="px-3 py-2">{s?.block ?? ""}</td>
                <td className="px-3 py-2">{s?.bundle ?? ""}</td>
                <td className="px-3 py-2">{s?.supplier_ref ?? ""}</td>
                <td className="px-3 py-2">{s?.warehouse_code ?? ""}</td>
                <td className="px-3 py-2">{s?.location_code ?? ""}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatDims(s?.length_cm ?? null, s?.width_cm ?? null)} = {formatQty(s?.qty_on_hand ?? 0, unit)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Pedir surtir: placas asignadas que no están en otra hoja abierta y cantidades de las líneas sin placas. */
function PickDialog({
  lines,
  activeByLine,
  slabs,
  inOpenDelivery,
  requested,
  defaultDate,
  pending,
  onClose,
  onSave,
}: {
  lines: OrderLine[];
  activeByLine: Map<string, Allocation[]>;
  slabs: Record<string, AllocatedSlab>;
  inOpenDelivery: Set<string>;
  requested: Map<string, number>;
  defaultDate: string | null;
  pending: boolean;
  onClose: () => void;
  onSave: (v: { stock_unit_ids: string[]; lines: { order_line_id: string; qty: number }[]; requested_date: string | null; notes: string | null }) => void;
}) {
  const tr = useTr(ERP_SALES);
  const candidates = lines.flatMap((l) => (activeByLine.get(l.id) ?? []).filter((a) => a.status === "activa" && !inOpenDelivery.has(a.stock_unit_id)).map((a) => ({ a, l })));
  const others = lines.filter((l) => l.line_kind !== "piedra").map((l) => ({ l, pending: Math.max(0, Number(l.qty) - (requested.get(l.id) ?? 0)) })).filter((x) => x.pending > 0);
  const [sel, setSel] = useState<Set<string>>(() => new Set(candidates.map((c) => c.a.stock_unit_id)));
  const [qty, setQty] = useState<Record<string, string>>({});
  const [date, setDate] = useState(defaultDate ?? "");
  const [notes, setNotes] = useState("");
  const chosenLines = others.map((x) => ({ order_line_id: x.l.id, qty: Number(qty[x.l.id] ?? 0) })).filter((x) => x.qty > 0);
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("Hoja de surtido")}
      description={tr("Elige lo que debe preparar Almacén. Las placas siguen asignadas al pedido hasta que salgan.")}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-sm">{sel.size} placas{chosenLines.length ? ` · ${chosenLines.length} conceptos` : ""}</span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{tr("Cerrar")}</Button>
            <Button disabled={pending || (!sel.size && !chosenLines.length)} onClick={() => onSave({ stock_unit_ids: [...sel], lines: chosenLines, requested_date: date || null, notes: notes.trim() || null })}>{tr("Pedir surtir")}</Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {candidates.length ? (
          <ul className="divide-y divide-(--border-card) rounded-2xl border border-(--border-card)">
            {candidates.map(({ a, l }) => {
              const s = slabs[a.stock_unit_id];
              return (
                <li key={a.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-(--surface-subtle)">
                    <input type="checkbox" checked={sel.has(a.stock_unit_id)} onChange={(e) => setSel((x) => { const n = new Set(x); if (e.target.checked) n.add(a.stock_unit_id); else n.delete(a.stock_unit_id); return n; })} />
                    <span className="font-mono text-xs">{s?.serial ?? "—"}</span>
                    <span className="text-xs text-(--ink-muted)">{l.description}{s?.location_code ? ` · ${s.location_code}` : ""}</span>
                    <span className="ml-auto text-xs tabular-nums">{formatDims(s?.length_cm ?? null, s?.width_cm ?? null)} · {formatQty(s?.qty_on_hand ?? 0, l.unit_code)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-(--ink-muted)">{tr("No hay placas asignadas pendientes de surtir. Primero asigna placas en las líneas de piedra.")}</p>
        )}
        {others.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-(--ink-muted)">{tr("Otros conceptos (por cantidad)")}</p>
            {others.map(({ l, pending: p }) => (
              <div key={l.id} className="flex items-center gap-3 text-sm">
                <span className="flex-1">{l.description} <span className="text-xs text-(--ink-muted)">(pendiente {formatQty(p, l.unit_code)})</span></span>
                <Input aria-label={tr("Cantidad de {description}", { description: l.description })} type="number" min="0" max={p} step="0.01" className="h-8 w-28 text-right" value={qty[l.id] ?? ""} onChange={(e) => setQty((x) => ({ ...x, [l.id]: e.target.value }))} />
              </div>
            ))}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Fecha solicitada")} htmlFor="pk-date"><Input id="pk-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label={tr("Notas para Almacén")} htmlFor="pk-notes"><Input id="pk-notes" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>
      </div>
    </Dialog>
  );
}

/** Allocate Inventory: placas recibidas del material, disponibles o apartadas (el apartado pasa al pedido). */
function AllocateDialog({ line, already, pending, onClose, onSave }: { line: OrderLine; already: Set<string>; pending: boolean; onClose: () => void; onSave: (ids: string[]) => void }) {
  const tr = useTr(ERP_SALES);
  const [rows, setRows] = useState<Candidate[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  useEffect(() => {
    realtimeClient()
      .from("v_stock_units")
      .select("id, serial, barcode, block, bundle, supplier_ref, length_cm, width_cm, qty_on_hand, warehouse_code, location_code, status, hold_customer")
      .eq("product_id", line.product_id!)
      .eq("logistics_status", "recibida")
      .neq("condition_status", "baja")
      .in("status", ["disponible", "apartada"])
      .gt("qty_on_hand", 0)
      .order("serial")
      .then(({ data }) => setRows(((data ?? []) as Candidate[]).filter((r) => !already.has(r.id))));
  }, [line.product_id, already]);
  const qty = (rows ?? []).filter((r) => sel.has(r.id)).reduce((s, r) => s + Number(r.qty_on_hand), 0);
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("Asignar placas")}
      description={`${line.description} · pedido ${formatQty(line.qty, line.unit_code)}`}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-sm tabular-nums">{sel.size} placas · {formatQty(qty, line.unit_code)}</span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{tr("Cerrar")}</Button>
            <Button disabled={pending || !sel.size} onClick={() => onSave([...sel])}>{tr("Asignar")}</Button>
          </div>
        </div>
      }
    >
      {rows === null ? (
        <p className="text-sm text-(--ink-muted)">{tr("Cargando placas…")}</p>
      ) : !rows.length ? (
        <p className="text-sm text-(--ink-muted)">{tr("No hay placas disponibles de este material.")}</p>
      ) : (
        <ul className="divide-y divide-(--border-card) rounded-2xl border border-(--border-card)">
          {rows.map((s) => (
            <li key={s.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-(--surface-subtle)">
                <input type="checkbox" checked={sel.has(s.id)} onChange={(e) => setSel((x) => { const n = new Set(x); if (e.target.checked) n.add(s.id); else n.delete(s.id); return n; })} />
                <span className="font-mono text-xs">{s.serial}</span>
                <span className="text-xs text-(--ink-muted)">{[s.block && `Bloque ${s.block}`, s.bundle && `Bundle ${s.bundle}`, s.location_code].filter(Boolean).join(" · ")}</span>
                {s.status === "apartada" && <Badge tone="warning" className="px-2 py-0 text-xs">Apartada · {s.hold_customer ?? "—"}</Badge>}
                <span className="ml-auto text-xs tabular-nums">{formatDims(s.length_cm, s.width_cm)} · {formatQty(s.qty_on_hand, line.unit_code)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-(--ink-muted)">{tr("Una placa apartada solo pasa al pedido si el apartado es de este cliente, tuyo, o si puedes liberar apartados de otros.")}</p>
    </Dialog>
  );
}

/** Update Item de SPS: cantidad, precio y descuento. No mueve inventario. */
function LineDialog({ line, cur, discountMax, canApprove, pending, onClose, onSave }: { line: OrderLine; cur: string; discountMax: number; canApprove: boolean; pending: boolean; onClose: () => void; onSave: (v: { qty: number; unit_price: number; discount_pct: number }) => void }) {
  const tr = useTr(ERP_SALES);
  const [v, setV] = useState({ qty: String(line.qty), unit_price: String(line.unit_price), discount_pct: String(line.discount_pct) });
  const over = Number(v.discount_pct) > Math.max(discountMax, Number(line.discount_pct)) && !canApprove;
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Ajustar línea")}
      description={line.description}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending || over} onClick={() => onSave({ qty: Number(v.qty), unit_price: Number(v.unit_price), discount_pct: Number(v.discount_pct) })}>{tr("Guardar")}</Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={`Cantidad (${line.unit_code === "M2" ? "m²" : line.unit_code})`} htmlFor="l-qty">
          <Input id="l-qty" type="number" inputMode="decimal" min="0" step="0.01" value={v.qty} onChange={(e) => setV({ ...v, qty: e.target.value })} />
        </Field>
        <Field label={`Precio (${cur})`} htmlFor="l-price">
          <Input id="l-price" type="number" inputMode="decimal" min="0" step="0.01" value={v.unit_price} onChange={(e) => setV({ ...v, unit_price: e.target.value })} />
        </Field>
        <Field label={tr("Descuento %")} htmlFor="l-disc">
          <Input id="l-disc" type="number" inputMode="decimal" min="0" max="100" step="0.5" value={v.discount_pct} onChange={(e) => setV({ ...v, discount_pct: e.target.value })} />
        </Field>
      </div>
      {over && <Alert tone="warning" className="mt-3">Ese descuento pasa del tope de {discountMax}%: lo pone Gerencia de ventas o Dirección.</Alert>}
    </Dialog>
  );
}

export type BankOption = { id: string; bank_name: string; currency_code: string; account_number: string | null };

function PaymentDialog({ cur, balance, banks, invoice = null, pending, onClose, onSave }: { cur: string; balance: number; banks: BankOption[]; invoice?: { id: string; label: string } | null; pending: boolean; onClose: () => void; onSave: (v: Record<string, unknown>) => void }) {
  const tr = useTr(ERP_SALES);
  const [v, setV] = useState({ received_on: today(), amount: balance > 0 ? String(balance) : "", method: "transferencia", reference: "", bank_account_id: banks.length === 1 ? banks[0].id : (banks.find((b) => b.currency_code === cur)?.id ?? ""), exchange_rate: "", notes: "" });
  // Una llave por diálogo abierto: si se envía dos veces (doble clic, red lenta), la base regresa el mismo anticipo.
  const [requestKey] = useState(() => crypto.randomUUID());
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Dialog
      open
      onClose={onClose}
      title={invoice ? tr("Registrar cobro de {label}", { label: invoice.label }) : tr("Registrar anticipo")}
      description={invoice ? tr("Saldo de la factura: {amount}", { amount: money(balance, cur) }) : tr("Saldo por cobrar: {amount}", { amount: money(balance, cur) })}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button
            disabled={pending || !(Number(v.amount) > 0) || Number(v.amount) > balance + 0.005 || !v.bank_account_id}
            onClick={() => onSave({ ...v, request_key: requestKey, amount: Number(v.amount), exchange_rate: v.exchange_rate ? Number(v.exchange_rate) : null, reference: v.reference || null, notes: v.notes || null, invoice_id: invoice?.id ?? null })}
          >
            {tr("Registrar")}
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Fecha en que se recibió")} htmlFor="p-date"><Input id="p-date" type="date" max={today()} value={v.received_on} onChange={set("received_on")} /></Field>
        <Field label={`Importe (${cur})`} htmlFor="p-amount" error={Number(v.amount) > balance + 0.005 ? tr("Es mayor que el saldo pendiente.") : undefined}>
          {/* Al entrar al campo se selecciona el importe sugerido: lo que se escribe lo reemplaza (no se suma al final). */}
          <Input id="p-amount" type="number" inputMode="decimal" min="0" max={balance} step="0.01" value={v.amount} onChange={set("amount")} onFocus={(e) => e.currentTarget.select()} />
        </Field>
        <Field label={tr("Forma de pago")} htmlFor="p-method">
          <Select id="p-method" value={v.method} onChange={set("method")}>
            {Object.entries(PAYMENT_METHOD_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </Select>
        </Field>
        <Field label={tr("Referencia")} htmlFor="p-ref" hint={tr("Folio SPEI, número de cheque…")}><Input id="p-ref" maxLength={120} value={v.reference} onChange={set("reference")} /></Field>
        <Field label={tr("Depositado en")} htmlFor="p-dep" hint={banks.length ? tr("Cuenta bancaria; de aquí sale la póliza.") : undefined}
          error={banks.length ? undefined : tr("No hay cuentas bancarias activas: dalas de alta en Configuración → Cuentas bancarias.")}>
          <Select id="p-dep" value={v.bank_account_id} onChange={set("bank_account_id")} disabled={!banks.length}>
            <option value="">{tr("Elige la cuenta")}</option>
            {banks.map((b) => <option key={b.id} value={b.id}>{`${b.bank_name} · ${b.currency_code}${b.account_number ? ` · ${b.account_number.slice(-4)}` : ""}`}</option>)}
          </Select>
        </Field>
        <Field label={tr("Tipo de cambio usado")} htmlFor="p-xr" hint={tr("Solo si pagó en otra moneda.")}><Input id="p-xr" type="number" inputMode="decimal" min="0" step="0.0001" value={v.exchange_rate} onChange={set("exchange_rate")} /></Field>
        <Field label={tr("Notas")} htmlFor="p-notes" className="sm:col-span-2"><Textarea id="p-notes" rows={2} maxLength={1000} value={v.notes} onChange={set("notes")} /></Field>
      </div>
    </Dialog>
  );
}

function ReasonDialog({ title, description, withDate, pending, onClose, onSave }: { title: string; description: string; withDate?: boolean; pending: boolean; onClose: () => void; onSave: (reason: string, date: string | null) => void }) {
  const tr = useTr(ERP_SALES);
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(today());
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button variant="danger" disabled={pending || !reason.trim()} onClick={() => onSave(reason, withDate ? date : null)}>{tr("Confirmar")}</Button>
        </div>
      }
    >
      <div className="grid gap-3">
        <Field label={tr("Motivo")} htmlFor="r-reason"><Textarea id="r-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {withDate && <Field label={tr("Fecha")} htmlFor="r-date"><Input id="r-date" type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
      </div>
    </Dialog>
  );
}

/** Alargar la fecha límite de las placas: atajos +7 / +15 / +30 días o una fecha (máximo 90 días desde hoy). */
function ExtendHoldDialog({ current, pending, onClose, onSave }: { current: string; pending: boolean; onClose: () => void; onSave: (until: string) => void }) {
  const tr = useTr(ERP_SALES);
  const t = today();
  const base = current > t ? current : t;
  const min = addDays(t, 1);
  const max = addDays(t, 90);
  const [until, setUntil] = useState(() => (addDays(base, 15) > max ? max : addDays(base, 15)));
  const valid = until >= min && until <= max;
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Alargar fecha de las placas")}
      description={tr("Hoy vencen el {date}. Queda en el historial del deal.", { date: fmtDate(current) })}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || !valid} onClick={() => onSave(until)}>{tr("Guardar")}</Button>
        </div>
      }
    >
      <div className="grid gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label={tr("Atajos")}>
          {[7, 15, 30].map((n) => {
            const d = addDays(base, n);
            const off = d > max;
            return (
              <button
                key={n}
                type="button"
                disabled={off}
                aria-pressed={until === d}
                onClick={() => setUntil(d)}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40",
                  until === d ? "border-(--ink) bg-(--ink) text-(--ink-on-inverse)" : "border-(--border-card) text-(--ink) hover:bg-(--surface-subtle)",
                )}
              >
                +{n} días
              </button>
            );
          })}
        </div>
        <Field label={tr("Nueva fecha")} htmlFor="h-until" hint={tr("Hasta 90 días a partir de hoy.")}>
          <Input id="h-until" type="date" min={min} max={max} value={until} onChange={(e) => setUntil(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
