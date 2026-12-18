"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Badge, Button, ButtonLink, buttonClasses, cn, DataTable, Dialog, DocColumn, DocColumns, DocField, DocSub, Field, Input, MenuItem, MenuSeparator, MoreMenu, Notice, NoticeStack, PageHeader, Select, SlabStrip, Textarea, Timeline, Totals, useToast, type DataColumn, type TimelineItem } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { useRealtime } from "@/lib/realtime";
import { formatQty } from "@/lib/erp/inventory";
import { money } from "../../../sales/shared";
import { approvePo, closePo, createSipl, getCloseReview, rejectPo, withdrawPo } from "../../actions";
import { PoDocsCard } from "./po-docs-card";
import {
  INCOTERMS, PO_STATUS_LABEL, PO_STATUS_TONE, SHIPMENT_METHOD_LABEL, SIPL_STATUS_LABEL, SIPL_STATUS_TONE, TRANSIT_LABEL, TRANSIT_STATUSES,
  approverName, fmtDate, supplierName, today, type CloseCheck, type CloseReview, type DocType, type DocsSummary, type PoDoc, type PoLine, type PoRow,
} from "../../shared";
import { reqLabel } from "../po-editor";
import { paymentTotals, type PaymentRow } from "../../../accounting/pagos-proveedores/shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { dateFormat } from "@/lib/i18n/format";

export type LineProgress = { billed: number; received: number };
/** Tarjeta del documento (mismo molde que el pedido). */
const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";
const whenFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });

/** Orden de compra emitida: renglones con su avance, sus SIPL y las acciones de Compras (nueva SIPL, cerrar, cancelar). */
export function PoView({ po, lines, progress, people, userId, canEdit, canApprove, showCosts, advances = null, canPay = false, docTypes, docs, siplDocs, canManageDocs, closeReminderDays, tasks, scheduled }: {
  po: PoRow; lines: PoLine[]; progress: Record<string, LineProgress>; people: Record<string, string>; userId: string; canEdit: boolean; canApprove: boolean; showCosts: boolean;
  advances?: PaymentRow[] | null; canPay?: boolean;
  /** Documentos de la OC: tipos (alcance «oc»), archivos y el resumen de los de cada SIPL. */
  docTypes: DocType[]; docs: PoDoc[]; siplDocs: Record<string, DocsSummary>; canManageDocs: boolean;
  /** Días después de recibir para avisar que la OC sigue abierta (Configuración → Compras). */
  closeReminderDays: number;
  /** Tarjeta «Pendientes» (ADR-119). */
  tasks?: React.ReactNode;
  /** Tarjeta «Pagos programados» (ADR-120). */
  scheduled?: React.ReactNode;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, setDialog] = useState<"sipl" | "close" | "cancel" | "approve" | "reject" | null>(null);
  const [stale, setStale] = useState(false);
  const own = useRef(0);
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("tú") : (people[id] ?? "—"));
  const open = po.status === "emitida" || po.status === "parcial";
  const sipls = po.supplier_invoices.slice().sort((a, b) => a.folio.localeCompare(b.folio));
  const live = sipls.filter((s) => s.status !== "cancelada");

  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    ({ table, record }) => {
      if (table === "supplier_payment_applications") return void router.refresh(); // el saldo de los anticipos, sin aviso
      if (table === "po_documents") return void (record?.po_id === po.id && router.refresh()); // la tarjeta ya dice quién subió cada archivo
      const mine = (table === "purchase_orders" && record?.id === po.id) || ((table === "supplier_invoices" || table === "supplier_payments") && record?.po_id === po.id);
      if (!mine) return;
      if (Date.now() - own.current > 4000) setStale(true);
      router.refresh();
    },
    { onResync: () => router.refresh() },
  );

  const run = (fn: () => Promise<{ ok: boolean; error?: string; data?: { id: string } }>, okMsg: string, goTo?: (id: string) => string) =>
    start(async () => {
      own.current = Date.now();
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? tr("No se pudo."));
      toast.ok(okMsg);
      setDialog(null);
      if (goTo && r.data?.id) router.push(goTo(r.data.id));
      else router.refresh();
    });

  const showAdvances = !!advances && po.status !== "borrador" && po.status !== "por_autorizar" && po.status !== "cancelada";
  const canCancel = canEdit && po.status !== "cerrada" && po.status !== "cancelada" && !live.length;
  const canClose = canEdit && (open || po.status === "recibida");
  const productLines = lines.filter((l) => l.line_kind === "producto");
  const ordered = productLines.reduce((s, l) => s + Number(l.qty), 0);
  const received = productLines.reduce((s, l) => s + Math.min(Number(l.qty), progress[l.id]?.received ?? 0), 0);
  const receivedPct = ordered > 0 ? (received / ordered) * 100 : 0;
  const rate = po.currency_code === "MXN" ? 1 : Number(po.exchange_rate ?? 0);
  // Recibida y abierta: días desde la última recepción (para el aviso).
  const lastReceived = live.map((s) => s.received_on).filter((d): d is string => !!d).sort().pop() ?? null;
  const daysOpen = po.status === "recibida" && lastReceived ? Math.max(0, Math.round((Date.parse(`${today()}T12:00:00`) - Date.parse(`${lastReceived}T12:00:00`)) / 86_400_000)) : null;
  // Lo recibido solo tiene sentido ya emitida.
  const showReceived = ordered > 0 && ["emitida", "parcial", "recibida", "cerrada"].includes(po.status);

  // Avance de la OC en «la placa»: autorizar → emitir → factura del proveedor → recibir → cerrar.
  const steps = [tr("Por autorizar"), tr("Emitida"), tr("Con factura (SIPL)"), tr("Recibida"), tr("Cerrada")];
  const step = po.status === "cancelada" ? null
    : po.status === "borrador" || po.status === "por_autorizar" ? 0
    : po.status === "emitida" ? (live.length ? 2 : 1)
    : po.status === "parcial" ? 3
    : po.status === "recibida" ? 4
    : 5;

  /** El botón negro: lo que sigue con la OC, si quien ve puede hacerlo. */
  const primary = (() => {
    if (po.status === "por_autorizar") return canApprove ? <Button disabled={pending} onClick={() => setDialog("approve")}>{tr("Autorizar OC")}</Button> : null;
    if (open && canEdit) return <Button onClick={() => setDialog("sipl")}>{tr("Agregar factura / packing list")}</Button>;
    if (po.status === "recibida" && canEdit) return <Button onClick={() => setDialog("close")}>{tr("Cerrar OC")}</Button>;
    return null;
  })();
  const menuClose = canClose && po.status !== "recibida";
  const menuAdvance = canPay && open;
  const menuWithdraw = canEdit && po.status === "por_autorizar";
  const hasMenu = menuClose || canCancel || menuAdvance || menuWithdraw || (po.status === "por_autorizar" && canApprove);

  const activity = (() => {
    const ev: (TimelineItem & { t: number })[] = [];
    const push = (date: string, it: Omit<TimelineItem, "when">) => ev.push({ ...it, when: whenFmt.format(new Date(date)), t: Date.parse(date) });
    const who = (id: string | null) => (id ? name(id) : undefined);
    push(po.created_at, { key: "new", icon: "document", title: tr("OC capturada"), sub: who(po.created_by) });
    if (po.approval_requested_at) push(po.approval_requested_at, { key: "req", icon: "shield", tone: "warning", title: tr("Se pidió autorización"), sub: [approverName(po.approval_role), who(po.approval_requested_by)].filter(Boolean).join(" · ") });
    if (po.rejected_at) push(po.rejected_at, { key: "rej", icon: "shield", tone: "danger", title: tr("OC rechazada"), sub: [who(po.rejected_by), po.reject_reason].filter(Boolean).join(" · ") });
    if (po.approved_at) push(po.approved_at, { key: "ok", icon: "shield", tone: "ok", title: tr("OC autorizada"), sub: [who(po.approved_by), po.approval_comment ? `«${po.approval_comment}»` : null].filter(Boolean).join(" · ") });
    if (po.issued_at) push(po.issued_at, { key: "iss", icon: "ship", tone: "info", title: tr("OC emitida"), sub: who(po.issued_by) });
    if (po.closed_at) push(po.closed_at, { key: "close", icon: "document", tone: po.status === "cancelada" ? "danger" : "neutral", title: po.status === "cancelada" ? tr("OC cancelada") : tr("OC cerrada"), sub: po.close_reason ?? undefined });
    return ev
      .sort((a, b) => b.t - a.t)
      .map((e) => {
        const it: TimelineItem & { t?: number } = { ...e };
        delete it.t;
        return it;
      });
  })();

  const columns: DataColumn<PoLine>[] = [
    {
      key: "producto",
      header: tr("Producto"),
      card: "title",
      cell: (l) => (
        <span className="block min-w-0">
          <span className="block font-medium text-(--ink)">{l.description}</span>
          <span className="block text-xs font-normal text-(--ink-muted)">
            {[l.products?.sku ?? (l.line_kind === "cargo" ? tr("Cargo") : null), l.purchase_requisitions ? reqLabel(l.purchase_requisitions) : null, l.eta ? tr("ETA {date}", { date: fmtDate(l.eta) }) : null].filter(Boolean).join(" · ")}
          </span>
        </span>
      ),
    },
    { key: "qty", header: tr("Cantidad"), align: "right", card: "sub", className: "whitespace-nowrap", cell: (l) => formatQty(l.qty, l.unit_code) },
    { key: "billed", header: tr("En SIPL"), align: "right", className: "whitespace-nowrap", cell: (l) => { const v = progress[l.id]?.billed ?? 0; return v ? formatQty(v, l.unit_code) : <span className="text-(--ink-muted)">—</span>; } },
    {
      key: "received",
      header: tr("Recibido"),
      align: "right",
      card: "meta",
      className: "whitespace-nowrap",
      cell: (l) => {
        const v = progress[l.id]?.received ?? 0;
        if (l.line_kind !== "producto") return <span className="text-(--ink-muted)">—</span>;
        const bal = Math.max(0, Number(l.qty) - v);
        return (
          <span>
            <span className="md:hidden">{tr("Recibido")} </span>
            {v ? formatQty(v, l.unit_code) : "0"}
            {bal > 0.0001 && <span className="block text-xs text-(--ink-muted)">{tr("faltan {qty}", { qty: formatQty(bal, l.unit_code) })}</span>}
          </span>
        );
      },
    },
    ...(showCosts
      ? [
          {
            key: "total",
            header: tr("Importe"),
            align: "right" as const,
            card: "amount" as const,
            className: "whitespace-nowrap",
            cell: (l: PoLine) => (
              <span>
                {money(l.line_total, po.currency_code)}
                <span className="block text-xs font-normal text-(--ink-muted)">{tr("{cost} c/u", { cost: money(l.unit_cost, po.currency_code) })}</span>
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/erp/purchases/ordenes", label: tr("Órdenes de compra") }}
        title={<>{tr("Orden de compra")} <span className="tabular-nums">{po.folio}</span></>}
        status={<Badge tone={PO_STATUS_TONE[po.status]}>{tl(PO_STATUS_LABEL[po.status])}</Badge>}
        lead={[supplierName(po.accounts), po.supplier_so ? tr("SO {so}", { so: po.supplier_so }) : null, po.ship_to ? tr("a {code}", { code: po.ship_to.code }) : null].filter(Boolean).join(" · ")}
        actions={
          <>
            <a href={`/imprimir/oc/${po.id}`} target="_blank" rel="noreferrer" className={buttonClasses({ variant: "secondary" })}>
              <Icon name="print" className="size-4" />
              {tr("Imprimir")}
            </a>
            {hasMenu && (
              <MoreMenu label={tr("Más acciones de la OC")}>
                {() => (
                  <>
                    {po.status === "por_autorizar" && canApprove && <MenuItem onClick={() => setDialog("reject")}>{tr("Rechazar")}</MenuItem>}
                    {menuWithdraw && <MenuItem onClick={() => run(() => withdrawPo(po.id), tr("La OC regresó a borrador"))} disabled={pending}>{tr("Regresar a borrador")}</MenuItem>}
                    {menuAdvance && <MenuItem onClick={() => router.push(`/erp/accounting/pagos-proveedores/nuevo?proveedor=${po.supplier_id}&oc=${po.id}`)}>{tr("Registrar anticipo")}</MenuItem>}
                    {menuClose && <MenuItem onClick={() => setDialog("close")}>{tr("Cerrar OC")}</MenuItem>}
                    {canCancel && (
                      <>
                        <MenuSeparator />
                        <MenuItem tone="danger" onClick={() => setDialog("cancel")}>{tr("Cancelar OC")}</MenuItem>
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

      {step !== null && <SlabStrip steps={steps} current={step} label={step >= steps.length ? tr("OC cerrada") : `${tr("Paso")} ${step + 1}/${steps.length} · ${steps[step]}`} />}

      <NoticeStack max={1}>
        {po.status === "cancelada" && <Notice tone="danger" title={tr("OC cancelada")}>{po.close_reason ?? tr("Ya no espera material.")}</Notice>}
        {po.status === "cerrada" && <Notice tone="info" title={tr("OC cerrada")}>{po.close_reason ?? tr("Ya no espera material.")}</Notice>}
        {daysOpen !== null && (
          <Notice
            tone={daysOpen >= closeReminderDays ? "warning" : "info"}
            title={daysOpen >= closeReminderDays ? tr("Recibida hace {n} días y sigue abierta", { n: daysOpen }) : tr("Recibida: falta cerrarla")}
            action={canEdit ? <Button size="sm" variant="secondary" onClick={() => setDialog("close")}>{tr("Revisar y cerrar")}</Button> : undefined}
          >
            {tr("Cuando estén registrados sus gastos (la cuenta de gastos del agente suele llegar después), ciérrala con la revisión.")}
          </Notice>
        )}
        {po.status === "por_autorizar" && (
          <Notice
            tone="warning"
            title={tr("Esperando autorización")}
            action={canApprove ? <Button size="sm" variant="secondary" disabled={pending} onClick={() => setDialog("reject")}>{tr("Rechazar")}</Button> : canEdit ? <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => withdrawPo(po.id), tr("La OC regresó a borrador"))}>{tr("Regresar a borrador")}</Button> : undefined}
          >
            {tr("Por el monto, la autoriza {role}.", { role: approverName(po.approval_role) })}{" "}
            {po.approval_requested_at && tr("Pidió {name} el {date}", { name: name(po.approval_requested_by), date: whenFmt.format(new Date(po.approval_requested_at)) })}
            {!canApprove && <span className="block">{tr("Mientras espera no se edita. Si hay que corregirla, regrésala a borrador.")}</span>}
          </Notice>
        )}
        {stale && (
          <Notice tone="info" title={tr("Otra persona actualizó esta OC")} onDismiss={() => setStale(false)}>
            {tr("Ya ves la versión más reciente.")}
          </Notice>
        )}
      </NoticeStack>

      <DocColumns>
        <DocColumn>
          <section className={cn(CARD, "max-lg:order-1")}>
            <h2 className="px-5 pb-1 pt-4 text-base font-medium text-(--ink)">{tr("Datos de la OC")}</h2>
            <dl className="grid gap-x-8 gap-y-5 px-5 pb-5 pt-3 sm:grid-cols-2">
              <DocField label={tr("Proveedor")}>
                {supplierName(po.accounts)}
                <DocSub>{po.accounts?.phone_e164 ?? null}</DocSub>
              </DocField>
              <DocField label={tr("Embarque")}>
                {po.ship_to ? `${po.ship_to.code} · ${po.ship_to.name}` : "—"}
                <DocSub>{po.requested_ship_date ? tr("Embarque solicitado {date}", { date: fmtDate(po.requested_ship_date) }) : null}</DocSub>
              </DocField>
              <DocField label={tr("Condiciones")}>
                {po.payment_terms_text ?? po.currency_code}
                <DocSub>{[po.payment_terms_text ? po.currency_code : null, po.exchange_rate && po.currency_code !== "MXN" ? `TC ${Number(po.exchange_rate).toFixed(4)}` : null, po.supplier_so ? tr("SO del proveedor {so}", { so: po.supplier_so }) : null].filter(Boolean).join(" · ") || null}</DocSub>
              </DocField>
              {(po.notes || po.internal_notes) && (
                <DocField label={tr("Notas")}>
                  <span className="whitespace-pre-line text-table font-normal">{po.notes ?? ""}</span>
                  <DocSub>{po.internal_notes ? tr("Internas: {text}", { text: po.internal_notes }) : null}</DocSub>
                </DocField>
              )}
            </dl>
          </section>

          <div className="min-w-0 space-y-5 max-lg:order-3">
            <section className={CARD}>
              <header className="flex flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-4">
                <h2 className="text-base font-medium text-(--ink)">{tr("Renglones")}</h2>
                {showReceived && <span className="text-xs text-(--ink-muted)">{tr("Recibido {pct}%", { pct: Math.round(receivedPct) })}</span>}
              </header>
              <div className="px-3 pb-3 md:px-0 md:pb-0">
                <DataTable rows={lines} columns={columns} rowKey={(l) => l.id} className="md:[&>div]:rounded-none md:[&>div]:border-x-0 md:[&>div]:border-b-0 md:[&>div]:shadow-none" />
              </div>
            </section>

            {/* Facturas del proveedor y packing lists (SIPL) */}
            <section className={CARD}>
              <header className="flex flex-wrap items-start justify-between gap-3 px-5 pb-2 pt-4">
                <div className="min-w-0">
                  <h2 className="text-base font-medium text-(--ink)">{tr("Facturas y packing lists")}</h2>
                  <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("Cada factura del proveedor con su embarque (SIPL).")}</p>
                </div>
              </header>
              {sipls.length ? (
                <ul className="divide-y divide-(--border-card) border-t border-(--border-card)">
                  {sipls.map((s) => (
                    <li key={s.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5", s.status === "cancelada" && "opacity-60")}>
                      <div className="min-w-0 flex-1">
                        <Link href={`/erp/purchases/sipl/${s.id}`} className="text-table font-medium text-(--ink) hover:underline">{tr("SIPL {folio}", { folio: s.folio })}</Link>
                        <p className="mt-0.5 text-xs text-(--ink-muted)">
                          {[s.container_number ? tr("Contenedor {n}", { n: s.container_number }) : null, s.status === "capturada" ? tl(TRANSIT_LABEL[s.transit_status]) : null, s.eta ? tr("ETA {date}", { date: fmtDate(s.eta) }) : null].filter(Boolean).join(" · ") || "—"}
                        </p>
                      </div>
                      <Badge tone={SIPL_STATUS_TONE[s.status]}>{tl(SIPL_STATUS_LABEL[s.status])}</Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-5 pb-5 pt-1 text-table text-(--ink-muted)">{tr("Aún no hay SIPL. Cuando el proveedor mande su factura y packing list, agrégalos aquí.")}</p>
              )}
            </section>

            {tasks}

            <PoDocsCard
              poId={po.id}
              open={po.status !== "cancelada"}
              types={docTypes}
              docs={docs}
              sipls={sipls.filter((s) => s.status !== "cancelada").map((s) => ({ id: s.id, folio: s.folio, summary: siplDocs[s.id] ?? null }))}
              people={people}
              userId={userId}
              canManage={canManageDocs}
              showCosts={showCosts}
            />

            {scheduled}

            {showAdvances && <AdvancesCard po={po} payments={advances!} canPay={canPay} />}
          </div>
        </DocColumn>

        <DocColumn>
          <aside className={cn(CARD, "p-5 max-lg:order-2")}>
            <h2 className="mb-4 text-base font-medium text-(--ink)">{tr("Resumen")}</h2>
            <Totals
              rows={[
                ...(showCosts
                  ? [
                      { key: "sub", label: tr("Subtotal"), value: money(po.subtotal, po.currency_code) },
                      { key: "tax", label: tr("Impuesto"), value: money(po.tax_total, po.currency_code) },
                      { key: "tot", label: `${tr("Total")} ${po.currency_code}`, value: money(po.total, po.currency_code), kind: "total" as const },
                      ...(po.currency_code !== "MXN" && rate > 0 ? [{ key: "mxn", label: tr("En pesos (TC {rate})", { rate: rate.toFixed(4) }), value: money(Math.round(po.total * rate * 100) / 100, "MXN"), kind: "muted" as const }] : []),
                    ]
                  : []),
                { key: "sipl", label: tr("Facturas (SIPL)"), value: String(live.length) },
                ...(showReceived ? [{ key: "rec", label: tr("Recibido"), value: `${Math.round(receivedPct)}%` }] : []),
              ]}
              meter={showReceived ? { pct: receivedPct, label: tr("Recibido"), tone: receivedPct >= 99.99 ? "ok" : "ink", hint: receivedPct >= 99.99 ? tr("Todo recibido.") : tr("Lo recibido de los productos de la OC.") } : undefined}
            />
          </aside>

          <aside className={cn(CARD, "p-5 max-lg:order-4")}>
            <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Actividad")}</h2>
            <Timeline items={activity} moreLabel={tr("Ver todo ({n})", { n: activity.length })} lessLabel={tr("Ver menos")} empty={tr("Sin actividad todavía.")} />
          </aside>
        </DocColumn>
      </DocColumns>

      {dialog === "sipl" && (
        <SiplDialog po={po} lines={lines} progress={progress} pending={pending} showCosts={showCosts} onClose={() => setDialog(null)}
          onSave={(v) => run(() => createSipl(po.id, v), tr("SIPL creada: ahora captura el packing list"), (id) => `/erp/purchases/sipl/${id}`)} />
      )}
      {dialog === "close" && (
        <CloseDialog folio={po.folio} poId={po.id} pending={pending} onClose={() => setDialog(null)} onSave={(t) => run(() => closePo(po.id, false, t), tr("OC cerrada"))} />
      )}
      {dialog === "approve" && (
        <ReasonDialog title={tr("Autorizar OC {folio}", { folio: po.folio })} description={tr("Queda emitida y Compras ya puede mandarla al proveedor.")} confirm={tr("Autorizar OC")} label={tr("Comentario (opcional)")} optional pending={pending} onClose={() => setDialog(null)} onSave={(t) => run(() => approvePo(po.id, t), tr("OC autorizada"))} />
      )}
      {dialog === "reject" && (
        <ReasonDialog title={tr("Rechazar OC {folio}", { folio: po.folio })} description={tr("Regresa a borrador con tu comentario para que Compras la corrija.")} confirm={tr("Rechazar")} label={tr("¿Por qué se rechaza?")} danger pending={pending} onClose={() => setDialog(null)} onSave={(t) => run(() => rejectPo(po.id, t), tr("OC rechazada"))} />
      )}
      {dialog === "cancel" && (
        <ReasonDialog title={tr("Cancelar OC {folio}", { folio: po.folio })} description={tr("Solo se cancela si no tiene SIPL.")} confirm={tr("Cancelar OC")} danger pending={pending} onClose={() => setDialog(null)} onSave={(t) => run(() => closePo(po.id, true, t), tr("OC cancelada"))} />
      )}
    </div>
  );
}

type SLine = { po_line_id: string | null; description: string; unit_code: string; billed_qty: string; unit_cost: string };

/** Add Supplier Invoice/Packing List: datos del embarque y cantidades facturadas por renglón (lo pendiente por omisión). */
function SiplDialog({ po, lines, progress, pending, showCosts, onClose, onSave }: {
  po: PoRow; lines: PoLine[]; progress: Record<string, LineProgress>; pending: boolean; showCosts: boolean; onClose: () => void; onSave: (v: Record<string, unknown>) => void;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const [h, setH] = useState({ invoice_number: "", invoice_date: "", bl_date: "", due_date: "", eta: "", shipment_method: "maritimo", shipment_terms: "FOB", container_number: "", freight_forwarder: "", transit_status: "no_enviado", exchange_rate: po.exchange_rate?.toString() ?? "", notes: "" });
  const [rows, setRows] = useState<SLine[]>(
    lines.map((l) => ({
      po_line_id: l.id, description: l.description, unit_code: l.unit_code,
      billed_qty: String(Math.max(0, Math.round((Number(l.qty) - (progress[l.id]?.billed ?? 0)) * 10000) / 10000)), unit_cost: String(l.unit_cost),
    })),
  );
  const f = (k: keyof typeof h) => ({ value: h[k], onChange: (e: { target: { value: string } }) => setH((x) => ({ ...x, [k]: e.target.value })) });
  const set = (i: number, patch: Partial<SLine>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const chosen = rows.filter((r) => Number(r.billed_qty) > 0);
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Nueva SIPL de la OC {folio}", { folio: po.folio })}
      description={tr("Factura del proveedor y packing list. El folio es el de la OC (o con letra si ya hay otra). Las placas se capturan en el siguiente paso.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || !chosen.length} onClick={() => onSave({ ...h, exchange_rate: po.currency_code === "MXN" ? null : h.exchange_rate, lines: chosen.map((r) => ({ ...r, unit_cost: showCosts ? r.unit_cost : null })) })}>{tr("Crear SIPL")}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={tr("Factura del proveedor")} htmlFor="sp-inv"><Input id="sp-inv" maxLength={80} {...f("invoice_number")} /></Field>
          <Field label={tr("Fecha de factura")} htmlFor="sp-invd"><Input id="sp-invd" type="date" {...f("invoice_date")} /></Field>
          <Field label={tr("Vence")} htmlFor="sp-due"><Input id="sp-due" type="date" {...f("due_date")} /></Field>
          <Field label={tr("Fecha de B/L (embarque)")} htmlFor="sp-bl"><Input id="sp-bl" type="date" {...f("bl_date")} /></Field>
          <Field label={tr("ETA")} htmlFor="sp-eta"><Input id="sp-eta" type="date" {...f("eta")} /></Field>
          <Field label={tr("Estado del viaje")} htmlFor="sp-ts"><Select id="sp-ts" {...f("transit_status")}>{TRANSIT_STATUSES.map((t) => <option key={t} value={t}>{tl(TRANSIT_LABEL[t])}</option>)}</Select></Field>
          <Field label={tr("Método")} htmlFor="sp-met"><Select id="sp-met" {...f("shipment_method")}>{Object.entries(SHIPMENT_METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label={tr("Incoterm")} htmlFor="sp-inc"><Select id="sp-inc" {...f("shipment_terms")}>{INCOTERMS.map((t) => <option key={t} value={t}>{t === "otro" ? "Otro" : t}</option>)}</Select></Field>
          <Field label={tr("Contenedor")} htmlFor="sp-cont"><Input id="sp-cont" maxLength={40} {...f("container_number")} /></Field>
          <Field label={tr("Agente de carga")} htmlFor="sp-ff" className="sm:col-span-2"><Input id="sp-ff" maxLength={120} {...f("freight_forwarder")} /></Field>
          {po.currency_code !== "MXN" && <Field label={tr("Tipo de cambio")} htmlFor="sp-rate"><Input id="sp-rate" inputMode="decimal" {...f("exchange_rate")} /></Field>}
        </div>
        <div className="overflow-x-auto rounded-xl border border-(--border-card)">
          <table className="w-full text-xs">
            <thead className="bg-(--surface-subtle) text-(--ink-muted)">
              <tr>
                <th className="px-3 py-2 text-left font-medium">{tr("Renglón")}</th>
                <th className="w-32 px-3 py-2 text-right font-medium">{tr("Facturado")}</th>
                {showCosts && <th className="w-32 px-3 py-2 text-right font-medium">{tr("Costo unitario")}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-(--border-card)">
              {rows.map((r, i) => (
                <tr key={r.po_line_id ?? `x${i}`}>
                  <td className="px-3 py-2">
                    {r.po_line_id ? <span className="font-medium text-(--ink)">{r.description}</span> : <Input aria-label={tr("Cargo extra")} placeholder={tr("Cargo extra (muestras, racks…)")} maxLength={300} value={r.description} onChange={(e) => set(i, { description: e.target.value })} />}
                  </td>
                  <td className="px-3 py-2"><Input aria-label={tr("Cantidad facturada")} inputMode="decimal" className="text-right" value={r.billed_qty} onChange={(e) => set(i, { billed_qty: e.target.value })} /></td>
                  {showCosts && <td className="px-3 py-2"><Input aria-label={tr("Costo unitario")} inputMode="decimal" className="text-right" value={r.unit_cost} onChange={(e) => set(i, { unit_cost: e.target.value })} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setRows((rs) => [...rs, { po_line_id: null, description: "", unit_code: "PZA", billed_qty: "1", unit_cost: "0" }])}>{tr("+ Cargo extra")}</Button>
        <Field label={tr("Notas impresas")} htmlFor="sp-notes"><Textarea id="sp-notes" rows={2} maxLength={2000} {...f("notes")} /></Field>
      </div>
    </Dialog>
  );
}

const CHECK_MARK: Record<CloseCheck["level"], string> = { ok: "✓", warning: "!", block: "×", info: "i" };
const CHECK_TONE: Record<CloseCheck["level"], string> = {
  ok: "bg-ok/15 text-ok", warning: "bg-warning/15 text-warning", block: "bg-danger/15 text-danger", info: "bg-(--surface-subtle) text-(--ink-muted)",
};

/** Cerrar la OC con la revisión de la base: si hay pendientes, se cierra igual escribiendo el motivo. */
function CloseDialog({ folio, poId, pending, onClose, onSave }: { folio: string; poId: string; pending: boolean; onClose: () => void; onSave: (t: string) => void }) {
  const tr = useTr(ERP_PURCHASES);
  const [review, setReview] = useState<CloseReview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [t, setT] = useState("");
  useEffect(() => {
    let alive = true;
    void getCloseReview(poId).then((r) => {
      if (!alive) return;
      if (r.ok && r.data) setReview(r.data);
      else setError(r.ok ? tr("No se pudo revisar la OC.") : r.error);
    });
    return () => { alive = false; };
  }, [poId, tr]);
  const blocked = (review?.blocking ?? 0) > 0;
  const withPending = (review?.pending ?? 0) > 0;
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={tr("Cerrar la OC {folio}", { folio })}
      description={tr("Al cerrarla ya no espera material; lo que falte vuelve a su requisición como «por comprar». Antes revisa:")}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-(--ink-muted)">
            {review && !blocked && withPending ? (review.pending === 1 ? tr("1 pendiente · para cerrar así escribe el motivo") : tr("{n} pendientes · para cerrar así escribe el motivo", { n: review.pending })) : ""}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
            <Button disabled={pending || !review || blocked || (withPending && !t.trim())} onClick={() => onSave(t)}>
              {withPending ? tr("Cerrar con pendientes") : tr("Cerrar OC")}
            </Button>
          </div>
        </div>
      }
    >
      {error ? (
        <Notice tone="danger" title={error} />
      ) : !review ? (
        <p className="py-6 text-center text-sm text-(--ink-muted)">{tr("Revisando la OC…")}</p>
      ) : (
        <>
          <ul className="divide-y divide-(--border-card) rounded-(--radius-nested) border border-(--border-card)">
            {review.checks.map((c) => (
              <li key={c.key} className="flex items-start gap-3 px-4 py-3">
                <span className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-xs font-bold", CHECK_TONE[c.level])}>{CHECK_MARK[c.level]}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-(--ink)">{c.title}</p>
                  {c.detail && <p className="text-xs text-(--ink-muted)">{c.detail}</p>}
                </div>
              </li>
            ))}
          </ul>
          {!blocked && (
            <Field className="mt-4" label={withPending ? tr("Motivo para cerrar con pendientes") : tr("Nota (opcional)")} htmlFor="cl-text">
              <Textarea id="cl-text" rows={2} maxLength={500} value={t} onChange={(e) => setT(e.target.value)} />
            </Field>
          )}
        </>
      )}
    </Dialog>
  );
}

function ReasonDialog({ title, description, confirm, danger, label, optional, pending, onClose, onSave }: { title: string; description: string; confirm: string; danger?: boolean; label?: string; optional?: boolean; pending: boolean; onClose: () => void; onSave: (t: string) => void }) {
  const tr = useTr(ERP_PURCHASES);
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
          <Button variant={danger ? "danger" : "primary"} disabled={pending || (!optional && !t.trim())} onClick={() => onSave(t)}>{confirm}</Button>
        </div>
      }
    >
      <Field label={label ?? tr("Motivo")} htmlFor="rs-text"><Textarea id="rs-text" rows={3} maxLength={500} value={t} onChange={(e) => setT(e.target.value)} /></Field>
    </Dialog>
  );
}

/** Anticipos al proveedor ligados a esta OC: anticipado, aplicado a sus facturas y por aplicar. */
function AdvancesCard({ po, payments, canPay }: { po: PoRow; payments: PaymentRow[]; canPay: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const live = payments.filter((p) => p.status === "registrado");
  const byCur = new Map<string, { paid: number; applied: number; pending: number }>();
  for (const p of live) {
    const t = paymentTotals(p);
    const x = byCur.get(p.currency_code) ?? { paid: 0, applied: 0, pending: 0 };
    byCur.set(p.currency_code, { paid: x.paid + Number(p.amount), applied: x.applied + t.applied, pending: x.pending + t.unapplied });
  }
  return (
    <section className={cn(CARD, "space-y-3 px-5 pb-5 pt-4 text-sm")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-medium text-(--ink)">{tr("Anticipos al proveedor")}</h2>
          <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("Se registra el pago hecho en el banco y se aplica cuando llega la factura del proveedor (SIPL).")}</p>
        </div>
        {canPay && (po.status === "emitida" || po.status === "parcial") && (
          <ButtonLink size="sm" variant="secondary" href={`/erp/accounting/pagos-proveedores/nuevo?proveedor=${po.supplier_id}&oc=${po.id}`}>{tr("+ Registrar anticipo")}</ButtonLink>
        )}
      </div>
      {live.length ? (
        <>
          <ul className="divide-y divide-(--border-card) rounded-xl border border-(--border-card)">
            {live.map((p) => {
              const t = paymentTotals(p);
              return (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-xs">
                  <span><Link href={`/erp/accounting/pagos-proveedores/${p.id}`} className="font-mono font-semibold hover:underline">{p.folio}</Link> · {fmtDate(p.paid_on)} · {p.bank_accounts?.bank_name ?? ""}{p.reference ? ` · ${p.reference}` : ""}</span>
                  <span className="tabular-nums">{money(p.amount, p.currency_code)}{t.unapplied > 0 && <span className="ml-2 text-warning">{tr("por aplicar")} {money(t.unapplied, p.currency_code)}</span>}</span>
                </li>
              );
            })}
          </ul>
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
            {[...byCur.entries()].map(([c, v]) => (
              <div key={c} className="flex gap-4">
                <span>{tr("Anticipado")} <b className="tabular-nums">{money(v.paid, c)}</b></span>
                <span>{tr("Aplicado")} <b className="tabular-nums">{money(v.applied, c)}</b></span>
                <span>{tr("Por aplicar")} <b className={`tabular-nums ${v.pending > 0 ? "text-warning" : ""}`}>{money(v.pending, c)}</b></span>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="text-xs text-(--ink-muted)">{tr("Sin anticipos.")}</p>
      )}
    </section>
  );
}
