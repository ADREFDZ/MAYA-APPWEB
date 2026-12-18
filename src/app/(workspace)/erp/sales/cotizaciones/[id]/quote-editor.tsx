"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { DocColumn, DocColumns, LineField, NUM_INPUT, Badge, Button, ButtonLink, buttonClasses, Checkbox, cn, Combobox, Dialog, DocField, DocSub, Field, HoldButton, Input, MenuItem, MenuLabel, MenuSeparator, MoreMenu, PageHeader, SaveBar, Select, SlabStrip, Textarea, Thumb, Totals, useToast } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { productImageUrl } from "@/lib/erp/product-image";
import { QUOTE_STEPS, quoteStep } from "@/lib/erp/order-progress";
import { dateFormat } from "@/lib/i18n/format";
import { realtimeClient } from "@/lib/realtime";
import { DocNextStep } from "@/components/crm/agenda/doc-next-step";
import { Notice, NoticeStack } from "@/components/ui";
import { CreditNotice } from "@/components/erp/credit-ui";
import type { CreditStatus } from "@/lib/erp/credit";
import { formatDims, formatQty } from "@/lib/erp/inventory";
import { approveQuote, checkPriceFloors, closeQuote, deleteDraftQuote, createQuote, markQuoteSent, saveQuote, submitQuote, type FloorCheck } from "../../actions";
import { netPrice, pct, profitability } from "@/lib/erp/pricing";
import { acceptQuote } from "../../orders-actions";
import { FULFILLMENT_LABEL, PROJECT_TYPE_LABEL, SEGMENT_LABEL } from "../../orders-shared";
import { LINE_KIND_LABEL, QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, lineAmounts, money, type LineKind, type QuoteLine, type QuoteRow } from "../../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";

export type ProductOpt = { id: string; sku: string; name: string; unit_code: string; product_type: string; stock_kind: string; image_path?: string | null; prices: Record<string, number>; special: Record<string, number> };
type Slab = { id: string; serial: string; block: string | null; bundle: string | null; length_cm: number | null; width_cm: number | null; qty_on_hand: number; location_code: string | null; status: string; hold_by: string | null; hold_customer: string | null };

const kindFor = (p: ProductOpt): LineKind =>
  p.stock_kind === "sobre_pedido" ? "sobre_pedido" : p.product_type === "accesorio" || p.product_type === "tarja" ? "accesorio" : "piedra";

/** Encabezado editable de la cotización (lo que se guarda con «Guardar cotización»). */
const headOf = (quote: QuoteRow) => ({
  currency_code: quote.currency_code,
  tax_code: quote.tax_code,
  payment_terms_code: quote.payment_terms_code ?? "",
  contact_id: quote.contact_id ?? "",
  notes: quote.notes ?? "",
  internal_notes: quote.internal_notes ?? "",
  expiry_date: quote.expiry_date ?? "",
  customer_po: quote.customer_po ?? "",
  project_name: quote.project_name ?? "",
  fulfillment_type: quote.fulfillment_type ?? "entrega",
  ship_to: quote.ship_to ?? "",
  end_use_segment: quote.end_use_segment ?? "",
  project_type: quote.project_type ?? "stock",
  secondary_owner_id: quote.secondary_owner_id ?? "",
});

/** Tarjeta del documento (mismo molde que el pedido). */
const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";
/** Columnas de «Material»: concepto, cantidad, precio, descuento, importe y menú. */
const QLINE_GRID = "@3xl:grid-cols-[minmax(0,1fr)_6.5rem_7.5rem_5.5rem_8rem_2.5rem] @3xl:gap-x-3";
/** Campo numérico alineado a la derecha y sin flechas (en columnas angostas tapaban la cifra). */
const dayFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" });
const fmtDay = (d: string) => dayFmt.format(new Date(`${d}T12:00:00`));

export function QuoteEditor({
  quote,
  credit = null,
  initialLines,
  products,
  units,
  taxes,
  terms,
  contacts,
  siblings,
  people,
  discountMax,
  commissionPct = 0.1,
  canEdit,
  canApprove,
  canSeeStock,
  order,
  taskTopic,
  userId,
  addUnitIds = [],
}: {
  quote: QuoteRow;
  /** Crédito y candado del cliente (ADR-132): aviso. */
  credit?: CreditStatus | null;
  initialLines: QuoteLine[];
  products: ProductOpt[];
  units: string[];
  taxes: { code: string; name: string; rate: number }[];
  terms: { code: string; name: string }[];
  contacts: { id: string; name: string }[];
  siblings: { id: string; folio: string; status: string; currency_code: string }[];
  people: Record<string, string>;
  discountMax: number;
  /** Comisión de venta sobre la rentabilidad (Configuración → Precios), para la estimada del resumen. */
  commissionPct?: number;
  canEdit: boolean;
  canApprove: boolean;
  canSeeStock: boolean;
  order: { id: string; folio: string } | null;
  /** Canal de actividades (Agenda) que puede escuchar quien ve. */
  taskTopic: string;
  userId: string;
  /** Placas que llegan de Inventario («Agregar a cotización»): se ponen en sus líneas sin guardar. */
  addUnitIds?: string[];
}) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [lines, setLines] = useState<QuoteLine[]>(initialLines);
  const [head, setHead] = useState(() => headOf(quote));
  const discard = () => {
    setLines(initialLines);
    setHead(headOf(quote));
    setDirty(false);
  };
  const [openLine, setOpenLine] = useState<number | null>(null);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
  const expired = !!quote.expiry_date && quote.expiry_date < today;
  // Cliente provisional (Público en general): se cotiza, pero no se crea pedido a su nombre (ADR-058).
  const provisional = Boolean(quote.accounts?.is_generic);
  const hd = (k: keyof typeof head) => ({ value: head[k], disabled: !editable, onChange: (e: { target: { value: string } }) => change(() => setHead((h) => ({ ...h, [k]: e.target.value }))) });
  const [dirty, setDirty] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [slabsFor, setSlabsFor] = useState<number | null>(null);
  const [decision, setDecision] = useState("");
  const [duplicating, setDuplicating] = useState(false);
  const [dupCurrency, setDupCurrency] = useState(quote.currency_code === "MXN" ? "USD" : "MXN");

  const editable = canEdit && ["borrador", "por_aprobar", "aprobada"].includes(quote.status);
  const rate = taxes.find((t) => t.code === head.tax_code)?.rate ?? 0;
  const totals = useMemo(() => {
    let sub = 0, dis = 0, max = 0;
    for (const l of lines) {
      const a = lineAmounts(l);
      sub += a.sub;
      dis += a.dis;
      max = Math.max(max, Number(l.discount_pct));
    }
    const base = sub - dis;
    const tax = Math.round(base * Number(rate) * 100) / 100;
    return { sub, dis, base, tax, total: base + tax, needsApproval: max > discountMax };
  }, [lines, rate, discountMax]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const cur = head.currency_code;

  // Precio mínimo (ADR-116): se revisa en el servidor al cambiar precios; el vendedor solo recibe «debajo del mínimo».
  const floorSig = useMemo(
    () => JSON.stringify(lines.flatMap((l, i) => {
      const p = l.product_id ? productById.get(l.product_id) : null;
      if (!p || p.unit_code !== l.unit_code || !(Number(l.unit_price) > 0)) return [];
      return [{ key: l.id ?? `new-${i}`, product_id: p.id, price: netPrice(Number(l.unit_price), Number(l.discount_pct)) }];
    })),
    [lines, productById],
  );
  const [floors, setFloors] = useState<FloorCheck | null>(null);
  useEffect(() => {
    const items = JSON.parse(floorSig) as { key: string; product_id: string; price: number }[];
    let alive = true;
    const t = setTimeout(async () => {
      if (!items.length) return void setFloors(null);
      const r = await checkPriceFloors(cur, items);
      if (alive && r.ok) setFloors(r.data ?? null);
    }, 450);
    return () => { alive = false; clearTimeout(t); };
  }, [floorSig, cur]);
  const floorOf = useMemo(() => new Map((floors?.items ?? []).map((x) => [x.key, x])), [floors]);
  const belowCount = (floors?.items ?? []).filter((x) => x.below).length;
  const profit = useMemo(() => {
    if (!floors?.costs) return null;
    let revenue = 0, cost = 0, missing = 0;
    lines.forEach((l, i) => {
      const a = lineAmounts(l);
      const f = floorOf.get(l.id ?? `new-${i}`);
      if (f?.cost != null) { revenue += a.total; cost += f.cost * Number(l.qty); }
      else if (a.total > 0) missing += 1;
    });
    if (!(revenue > 0)) return null;
    return { ...profitability(revenue, Math.round(cost * 100) / 100, commissionPct), cost: Math.round(cost * 100) / 100, missing };
  }, [floors, floorOf, lines, commissionPct]);

  const change = (fn: () => void) => { fn(); setDirty(true); };
  const setLine = (i: number, patch: Partial<QuoteLine>) => change(() => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l))));

  const addProduct = (id: string | null) => {
    setAdding(null);
    if (!id) return;
    const p = productById.get(id);
    if (!p) return;
    change(() =>
      setLines((ls) => [
        ...ls,
        {
          line_kind: kindFor(p), product_id: p.id, description: p.name, unit_code: p.unit_code, qty: 1,
          unit_price: p.special[cur] ?? p.prices[cur] ?? 0, discount_pct: 0,
          notes: p.special[cur] !== undefined ? tr("Precio especial del cliente") : p.prices[cur] === undefined ? tr("Sin precio de lista en {cur}", { cur: cur }) : null,
          stock_unit_ids: [], sold_as: false, hide_line: false, purchasing_note: null,
        },
      ]),
    );
  };
  // Placas que llegan de Inventario: se suman a la línea de su material (o a una línea nueva) y queda sin guardar.
  const added = useRef(false);
  useEffect(() => {
    if (added.current || !addUnitIds.length) return;
    added.current = true;
    window.history.replaceState(null, "", window.location.pathname);
    if (!editable) return void toast.error(tr("Esta cotización ya no se puede editar: elige otra o crea una nueva desde el deal."));
    realtimeClient()
      .from("v_stock_units")
      .select("id, product_id, qty_on_hand, status, hold_by, logistics_status, condition_status")
      .in("id", addUnitIds)
      .then(({ data }) => {
        const ok = ((data ?? []) as { id: string; product_id: string; qty_on_hand: number; status: string; hold_by: string | null; logistics_status: string; condition_status: string }[]).filter(
          (u) => u.logistics_status === "recibida" && u.condition_status === "buena" && Number(u.qty_on_hand) > 0 && (u.status === "disponible" || (u.status === "apartada" && u.hold_by === userId)),
        );
        const skipped = addUnitIds.length - ok.length;
        if (!ok.length) return void toast.error(tr("Esas placas ya no están disponibles."));
        const byProduct = new Map<string, typeof ok>();
        for (const u of ok) byProduct.set(u.product_id, [...(byProduct.get(u.product_id) ?? []), u]);
        const known = new Map(ok.map((u) => [u.id, Number(u.qty_on_hand)]));
        const qtyOf = (ids: string[]) => ids.reduce((t, id) => t + (known.get(id) ?? 0), 0);
        change(() =>
          setLines((ls) => {
            let next = [...ls];
            for (const [pid, list] of byProduct) {
              const p = productById.get(pid);
              const ids = list.map((u) => u.id);
              const i = next.findIndex((l) => l.product_id === pid && l.line_kind === "piedra");
              if (i >= 0) {
                const merged = [...new Set([...next[i].stock_unit_ids, ...ids])];
                const extra = qtyOf(ids.filter((id) => !next[i].stock_unit_ids.includes(id)));
                const base = next[i].stock_unit_ids.length ? Number(next[i].qty) : 0;
                next[i] = { ...next[i], stock_unit_ids: merged, qty: Math.round((base + extra) * 100) / 100 };
              } else if (p) {
                next = [...next, {
                  line_kind: kindFor(p), product_id: p.id, description: p.name, unit_code: p.unit_code,
                  qty: Math.round(qtyOf(ids) * 100) / 100,
                  unit_price: p.special[cur] ?? p.prices[cur] ?? 0, discount_pct: 0,
                  notes: p.special[cur] !== undefined ? tr("Precio especial del cliente") : p.prices[cur] === undefined ? tr("Sin precio de lista en {cur}", { cur: cur }) : null,
                  stock_unit_ids: ids, sold_as: false, hide_line: false, purchasing_note: null,
                }];
              }
            }
            return next;
          }),
        );
        toast.ok(`${ok.length} ${ok.length === 1 ? "placa agregada" : "placas agregadas"}${skipped ? ` (${skipped} ya no estaban disponibles)` : ""}. Revisa precios y guarda.`);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addFree = () => change(() => setLines((ls) => [...ls, { line_kind: "otro", product_id: null, description: "", unit_code: units.includes("PZA") ? "PZA" : units[0], qty: 1, unit_price: 0, discount_pct: 0, notes: null, stock_unit_ids: [], sold_as: true, hide_line: false, purchasing_note: null }]));

  const payload = () => ({
    currency_code: head.currency_code,
    tax_code: head.tax_code,
    payment_terms_code: head.payment_terms_code || null,
    contact_id: head.contact_id || null,
    notes: head.notes || null,
    internal_notes: head.internal_notes || null,
    expiry_date: head.expiry_date || null,
    customer_po: head.customer_po || null,
    project_name: head.project_name || null,
    fulfillment_type: head.fulfillment_type,
    ship_to: head.ship_to || null,
    end_use_segment: head.end_use_segment || null,
    project_type: head.project_type,
    secondary_owner_id: head.secondary_owner_id || null,
    lines: lines.map((l) => ({ ...l, qty: Number(l.qty), unit_price: Number(l.unit_price), discount_pct: Number(l.discount_pct) })),
  });
  const save = (then?: () => Promise<void>) =>
    start(async () => {
      const r = await saveQuote(quote.id, payload());
      if (!r.ok) return void toast.error(r.error);
      setDirty(false);
      if (then) await then();
      else toast.ok(tr("Cotización guardada"));
      router.refresh();
    });
  const submit = () =>
    save(async () => {
      const r = await submitQuote(quote.id);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(r.data?.status === "por_aprobar" ? tr("Enviada a Gerencia para aprobar el descuento") : tr("Lista para enviar al cliente"));
    });
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? tr("No se pudo."));
      toast.ok(okMsg);
      router.refresh();
    });
  const duplicate = () =>
    start(async () => {
      const r = await createQuote(quote.deal_id, { currency_code: dupCurrency, copy_from: quote.id });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Nueva versión creada"));
      router.push(`/erp/sales/cotizaciones/${r.data!.id}`);
    });

  // Eliminar un borrador que nunca se envió (ADR-059): regresa al deal.
  const removeDraft = async () => {
    start(async () => {
      const r = await deleteDraftQuote(quote.id);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(`Borrador ${quote.folio} eliminado`);
      router.push(`/crm/deals?deal=${quote.deal_id}`);
    });
  };

  // Aceptar la cotización: crea el pedido «Por confirmar» con las placas elegidas asignadas (ADR-042).
  const accept = () =>
    start(async () => {
      const r = await acceptQuote(quote.id);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Pedido creado: queda por confirmar hasta el anticipo"));
      router.push(`/erp/sales/pedidos/${r.data!.id}`);
    });

  const customer = quote.accounts?.trade_name || quote.accounts?.legal_name || "—";
  const step = quoteStep(quote.status);
  const steps = QUOTE_STEPS.map((x) => tr(x));
  const taxName = taxes.find((t) => t.code === head.tax_code)?.name ?? tr("IVA");
  const otherVersions = siblings.filter((x) => x.id !== quote.id);
  const canCancel = canEdit && ["borrador", "por_aprobar", "aprobada"].includes(quote.status);
  const canReject = canEdit && quote.status === "enviada";

  /** El botón negro: lo que sigue con la cotización. */
  const primary = (() => {
    if (order) return <ButtonLink href={`/erp/sales/pedidos/${order.id}`}>{tr("Ver pedido {folio}", { folio: order.folio })}</ButtonLink>;
    if (editable && quote.status !== "aprobada") return <Button disabled={pending || !lines.length} onClick={submit}>{totals.needsApproval ? tr("Pedir aprobación") : tr("Lista para enviar")}</Button>;
    if (canEdit && quote.status === "aprobada" && !dirty) return <Button disabled={pending} onClick={() => run(() => markQuoteSent(quote.id), tr("Marcada como enviada; el deal pasó a «Cotización enviada»"))}>{tr("Marcar como enviada")}</Button>;
    if (canEdit && quote.status === "enviada") return <Button disabled={pending || provisional} title={provisional ? tr("Primero cambia al cliente real") : undefined} onClick={accept}>{tr("El cliente la aceptó: crear pedido")}</Button>;
    return null;
  })();
  // En «lista para enviar» también se puede aceptar directo (sin marcarla como enviada).
  const acceptFromMenu = canEdit && quote.status === "aprobada" && !dirty && !order;

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/erp/sales/cotizaciones", label: tr("Cotizaciones") }}
        title={<>{tr("Cotización")} <span className="tabular-nums">{quote.folio}</span></>}
        status={<Badge tone={QUOTE_STATUS_TONE[quote.status]}>{tl(QUOTE_STATUS_LABEL[quote.status])}</Badge>}
        lead={
          <>
            {head.project_name && <>{head.project_name} · </>}
            <Link href={`/crm/cuentas/${quote.account_id}`} className="font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)">{customer}</Link>
            {quote.deals && <> · {tr("deal")} <Link href={`/crm/deals?deal=${quote.deal_id}`} className="font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)">{quote.deals.code}</Link></>}
          </>
        }
        actions={
          <>
            <a href={`/imprimir/cotizacion/${quote.id}`} target="_blank" rel="noreferrer" className={buttonClasses({ variant: "secondary" })}>
              <Icon name="print" className="size-4" />
              {tr("Imprimir / PDF")}
            </a>
            <MoreMenu label={tr("Más acciones de la cotización")}>
              {() => (
                <>
                  {acceptFromMenu && <MenuItem onClick={accept} disabled={pending || provisional}>{tr("El cliente la aceptó: crear pedido")}</MenuItem>}
                  {canEdit && <MenuItem onClick={() => setDuplicating(true)}>{tr("Duplicar como nueva versión")}</MenuItem>}
                  {otherVersions.length > 0 && (
                    <>
                      <MenuSeparator />
                      <MenuLabel>{tr("Otras versiones")}</MenuLabel>
                      {otherVersions.map((v) => (
                        <MenuItem key={v.id} onClick={() => router.push(`/erp/sales/cotizaciones/${v.id}`)} hint={v.currency_code}>{v.folio} · {tl(QUOTE_STATUS_LABEL[v.status as keyof typeof QUOTE_STATUS_LABEL] ?? v.status)}</MenuItem>
                      ))}
                    </>
                  )}
                  <MenuSeparator />
                  <MenuItem onClick={() => router.push(`/crm/deals?deal=${quote.deal_id}`)}>{tr("Ver deal {code}", { code: quote.deals?.code ?? "" })}</MenuItem>
                  {(canReject || canCancel) && <MenuSeparator />}
                  {canReject && <MenuItem onClick={() => run(() => closeQuote(quote.id, "rechazada"), tr("Marcada como rechazada por el cliente"))} disabled={pending}>{tr("El cliente la rechazó")}</MenuItem>}
                  {canCancel && <MenuItem tone="danger" onClick={() => run(() => closeQuote(quote.id, "cancelada"), tr("Cotización cancelada"))} disabled={pending}>{tr("Cancelar cotización")}</MenuItem>}
                </>
              )}
            </MoreMenu>
            {primary && <div className="max-sm:order-first max-sm:w-full max-sm:[&>*]:w-full">{primary}</div>}
          </>
        }
      />

      {step !== null && (
        <SlabStrip
          steps={steps}
          current={step}
          label={step >= steps.length ? tr("Cotización aceptada") : quote.status === "por_aprobar" ? `${tr("Paso")} 1/${steps.length} · ${tl(QUOTE_STATUS_LABEL.por_aprobar)}` : `${tr("Paso")} ${step + 1}/${steps.length} · ${steps[step]}`}
        />
      )}

      <NoticeStack max={1}>
        {quote.status === "por_aprobar" && (
          <Notice
            tone="warning"
            title={tr("Descuento en revisión")}
            action={
              canApprove ? (
                <>
                  <Button size="sm" variant="danger" disabled={pending} onClick={() => run(() => approveQuote(quote.id, false, decision), tr("Descuento rechazado; regresó a borrador"))}>
                    {tr("Rechazar")}
                  </Button>
                  <Button size="sm" disabled={pending} onClick={() => run(() => approveQuote(quote.id, true, decision), tr("Descuento aprobado"))}>
                    {tr("Aprobar")}
                  </Button>
                </>
              ) : undefined
            }
          >
            {tr("Hay un descuento mayor a {pct}%: lo aprueba Gerencia de ventas o Dirección.", { pct: discountMax })}
            {canApprove && (
              <Input aria-label={tr("Comentario")} placeholder={tr("Comentario (obligatorio para rechazar)")} value={decision} onChange={(e) => setDecision(e.target.value)} className="mt-2 h-8 w-full max-w-sm text-xs" />
            )}
          </Notice>
        )}
        {quote.approval_notes && quote.status === "borrador" && (
          <Notice tone="danger" title={tr("Descuento rechazado")}>
            {quote.approval_notes}
          </Notice>
        )}
        {provisional && !order && quote.status !== "reemplazada" && (
          <Notice tone="warning" title={tr("Cliente provisional (Público en general)")}>
            {tr("Antes de aceptar, cambia al cliente real con sus datos fiscales: en el deal, «Cliente y cotizaciones» → «Cambiar».")}
          </Notice>
        )}
        {expired && !order && (
          <Notice tone="warning" title={tr("Venció el {expiry_date}", { expiry_date: quote.expiry_date ? fmtDay(quote.expiry_date) : "" })}>
            {tr("Para aceptarla, duplícala como nueva versión y revisa los precios.")}
          </Notice>
        )}
        {quote.status === "reemplazada" && (
          <Notice tone="info" title={tr("Otra versión fue aceptada")}>
            {tr("Esta queda como historial y ya no se puede aceptar.")}
          </Notice>
        )}
        {!editable && !["por_aprobar", "aprobada", "reemplazada", "aceptada"].includes(quote.status) && (
          <Notice tone="info" title={tr("Esta cotización ya no se edita")}>
            {tr("Para cambiar algo, duplícala como nueva versión.")}
          </Notice>
        )}
        {["borrador", "por_aprobar", "aprobada", "enviada"].includes(quote.status) && <CreditNotice c={credit} />}
      </NoticeStack>

      <DocColumns>
        <DocColumn>
          {/* Datos de la cotización: campos mientras se edita; lectura cuando ya no */}
          <section className={cn(CARD, "max-lg:order-1")}>
            <h2 className="px-5 pb-1 pt-4 text-base font-medium text-(--ink)">{tr("Datos de la cotización")}</h2>
            {editable ? (
              <div className="grid gap-x-4 gap-y-3 px-5 pb-5 pt-3 sm:grid-cols-2">
                <Field label={tr("Obra (job name)")} htmlFor="q-job" className="sm:col-span-2"><Input id="q-job" maxLength={200} {...hd("project_name")} /></Field>
                <Field label={tr("Contacto")} htmlFor="q-contact">
                  <Select id="q-contact" {...hd("contact_id")}>
                    <option value="">—</option>
                    {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </Select>
                </Field>
                <Field label={tr("Vendedor 2")} htmlFor="q-rep2">
                  <Select id="q-rep2" {...hd("secondary_owner_id")}><option value="">—</option>{Object.entries(people).sort((a, b) => a[1].localeCompare(b[1], "es")).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</Select>
                </Field>
                <Field label={tr("Entrega")} htmlFor="q-ful">
                  <Select id="q-ful" {...hd("fulfillment_type")}>{Object.entries(FULFILLMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{tl(v)}</option>)}</Select>
                </Field>
                <Field label={tr("Vence")} htmlFor="q-exp" hint={tr("Vacío = sin vencimiento.")}><Input id="q-exp" type="date" {...hd("expiry_date")} /></Field>
                {head.fulfillment_type !== "recoge" && (
                  <Field label={tr("Enviar a")} htmlFor="q-ship" className="sm:col-span-2"><Input id="q-ship" maxLength={500} {...hd("ship_to")} /></Field>
                )}
                <Field label={tr("Moneda")} htmlFor="q-cur" hint={tr("Cambiarla no convierte los precios: para otra moneda usa «Duplicar».")}>
                  <Select id="q-cur" {...hd("currency_code")}>
                    <option value="MXN">{tr("MXN")}</option>
                    <option value="USD">{tr("USD")}</option>
                  </Select>
                </Field>
                <Field label={tr("IVA")} htmlFor="q-tax">
                  <Select id="q-tax" {...hd("tax_code")}>{taxes.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</Select>
                </Field>
                <Field label={tr("Condiciones de pago")} htmlFor="q-terms">
                  <Select id="q-terms" {...hd("payment_terms_code")}>
                    <option value="">—</option>
                    {terms.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
                  </Select>
                </Field>
                <Field label={tr("OC del cliente")} htmlFor="q-po"><Input id="q-po" maxLength={80} {...hd("customer_po")} /></Field>
                <Field label={tr("Tipo de proyecto")} htmlFor="q-ptype">
                  <Select id="q-ptype" {...hd("project_type")}>{Object.entries(PROJECT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{tl(v)}</option>)}</Select>
                </Field>
                <Field label={tr("Segmento")} htmlFor="q-seg">
                  <Select id="q-seg" {...hd("end_use_segment")}><option value="">—</option>{Object.entries(SEGMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{tl(v)}</option>)}</Select>
                </Field>
              </div>
            ) : (
              <dl className="grid gap-x-8 gap-y-5 px-5 pb-5 pt-3 sm:grid-cols-2">
                <DocField label={tr("Cliente")}>
                  {quote.accounts?.legal_name ?? customer}
                  <DocSub>{contacts.find((c) => c.id === quote.contact_id)?.name ?? null}</DocSub>
                </DocField>
                <DocField label={tr("Entrega")}>
                  {tl(FULFILLMENT_LABEL[quote.fulfillment_type ?? "entrega"])}
                  <DocSub>{quote.fulfillment_type !== "recoge" ? (quote.ship_to ?? null) : null}</DocSub>
                </DocField>
                <DocField label={tr("Vendedor")}>
                  {people[quote.owner_id] ?? "—"}
                  <DocSub>{quote.secondary_owner_id ? tr("Con {name}", { name: people[quote.secondary_owner_id] ?? "—" }) : null}</DocSub>
                  <DocSub>{[quote.project_type ? tl(PROJECT_TYPE_LABEL[quote.project_type]) : null, quote.end_use_segment ? tl(SEGMENT_LABEL[quote.end_use_segment]) : null].filter(Boolean).join(" · ") || null}</DocSub>
                </DocField>
                <DocField label={tr("Condiciones")}>
                  {terms.find((t) => t.code === quote.payment_terms_code)?.name ?? `${quote.currency_code} · ${taxName}`}
                  <DocSub>{[quote.expiry_date ? tr("Vence el {date}", { date: fmtDay(quote.expiry_date) }) : tr("Sin vencimiento"), quote.customer_po ? tr("OC del cliente {po}", { po: quote.customer_po }) : null].filter(Boolean).join(" · ")}</DocSub>
                </DocField>
              </dl>
            )}
          </section>

          <div className="min-w-0 space-y-5 max-lg:order-3">
            {/* Material: cada concepto con cantidad, precio, descuento e importe */}
            <section className={cn(CARD, "@container")}>
              <h2 className="px-5 pb-2 pt-4 text-base font-medium text-(--ink)">{tr("Material")}</h2>
              <div className={cn(QLINE_GRID, "hidden border-b border-(--border-card) px-5 pb-2 text-xs text-(--ink-muted) @3xl:grid")}>
                <span>{tr("Concepto")}</span>
                <span className="text-right">{tr("Cantidad")}</span>
                <span className="text-right">{tr("Precio ({cur})", { cur })}</span>
                <span className="text-right">{tr("Desc. %")}</span>
                <span className="text-right">{tr("Importe")}</span>
                <span />
              </div>
              {lines.length === 0 ? (
                <p className="px-5 py-5 text-table text-(--ink-muted)">{tr("Agrega materiales, accesorios u otros conceptos.")}</p>
              ) : (
                <ul className="divide-y divide-(--border-card)">
                  {lines.map((l, i) => {
                    const a = lineAmounts(l);
                    const p = l.product_id ? productById.get(l.product_id) : null;
                    const over = Number(l.discount_pct) > discountMax;
                    return (
                      <li key={l.id ?? `new-${i}`} className="px-5 py-3.5">
                        <div className={cn(QLINE_GRID, "grid gap-y-3 @3xl:items-start")}>
                          <div className="flex min-w-0 gap-3">
                            <Thumb src={productImageUrl(p?.image_path, "sm")} size={40} className="mt-0.5 hidden @3xl:flex" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <Badge className="shrink-0 px-2 py-0 text-xs">{tl(LINE_KIND_LABEL[l.line_kind])}</Badge>
                                {editable ? (
                                  <Input aria-label={tr("Descripción")} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} className="h-9 text-sm" />
                                ) : (
                                  <span className="min-w-0 text-table font-medium text-(--ink)">{l.description}</span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-(--ink-muted)">
                                {[p?.sku, l.unit_code === "M2" ? "m²" : l.unit_code, l.notes, l.sold_as ? tr("Se imprime como se escribió") : null, l.hide_line ? tr("No se imprime") : null, l.purchasing_note ? tr("Compras: {note}", { note: l.purchasing_note }) : null].filter(Boolean).join(" · ")}
                                {l.line_kind === "piedra" && canSeeStock && (editable || l.stock_unit_ids.length > 0) && (
                                  <>
                                    {" · "}
                                    <button type="button" onClick={() => setSlabsFor(i)} className="font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)">
                                      {l.stock_unit_ids.length === 1 ? tr("1 placa elegida") : l.stock_unit_ids.length ? tr("{n} placas elegidas", { n: l.stock_unit_ids.length }) : tr("Elegir placas")}
                                    </button>
                                  </>
                                )}
                              </p>
                              {floorOf.get(l.id ?? `new-${i}`)?.below && (() => {
                                const f = floorOf.get(l.id ?? `new-${i}`)!;
                                return (
                                  <p className="mt-1 flex items-center gap-1.5 text-xs text-warning">
                                    <span className="inline-block size-1.5 shrink-0 rounded-full bg-warning" aria-hidden />
                                    {floors?.costs && f.min != null
                                      ? tr("Debajo del precio mínimo · neto {net}, mínimo {min}", { net: money(netPrice(Number(l.unit_price), Number(l.discount_pct)), cur), min: money(f.min, cur) })
                                      : tr("Debajo del precio mínimo")}
                                  </p>
                                );
                              })()}
                              {openLine === i && (
                                <div className="mt-2 flex flex-wrap items-center gap-4 rounded-[12px] bg-(--surface-canvas) px-3 py-2.5 text-xs">
                                  <Checkbox label={tr("Imprimir la descripción escrita (Sold as)")} checked={l.sold_as} disabled={!editable} onChange={(e) => setLine(i, { sold_as: e.target.checked })} />
                                  <Checkbox label={tr("No imprimir esta línea")} checked={l.hide_line} disabled={!editable} onChange={(e) => setLine(i, { hide_line: e.target.checked })} />
                                  <Input aria-label={tr("Nota para Compras")} placeholder={tr("Nota para Compras (proveedor, medidas a pedir…)")} maxLength={300} value={l.purchasing_note ?? ""} disabled={!editable} onChange={(e) => setLine(i, { purchasing_note: e.target.value || null })} className="h-8 max-w-md text-xs" />
                                </div>
                              )}
                            </div>
                          </div>
                          {/* En celular: tres campos en fila; en escritorio cada uno es su columna */}
                          {editable ? (
                          <div className="grid grid-cols-3 gap-2 @3xl:contents">
                            <LineField label={tr("Cantidad")}>
                              <Input aria-label={tr("Cantidad")} type="number" inputMode="decimal" min="0" step="0.01" value={l.qty} disabled={!editable || l.stock_unit_ids.length > 0} onChange={(e) => setLine(i, { qty: e.target.value as unknown as number })} className={NUM_INPUT} />
                            </LineField>
                            <LineField label={tr("Precio")}>
                              <Input aria-label={tr("Precio")} type="number" inputMode="decimal" min="0" step="0.01" value={l.unit_price} disabled={!editable} onChange={(e) => setLine(i, { unit_price: e.target.value as unknown as number })} className={NUM_INPUT} />
                            </LineField>
                            <LineField label={tr("Desc. %")}>
                              <Input aria-label={tr("Descuento")} type="number" inputMode="decimal" min="0" max="100" step="0.5" value={l.discount_pct} disabled={!editable} onChange={(e) => setLine(i, { discount_pct: e.target.value as unknown as number })} className={cn(NUM_INPUT, over && "border-warning")} />
                            </LineField>
                          </div>
                          ) : (
                            <>
                              <p className="text-xs tabular-nums text-(--ink-muted) @3xl:hidden">
                                {formatQty(l.qty, l.unit_code)} × {money(l.unit_price, cur)}{Number(l.discount_pct) > 0 ? ` · −${Number(l.discount_pct)}%` : ""}
                              </p>
                              <span className="hidden pt-0.5 text-right text-table tabular-nums text-(--ink) @3xl:block">{formatQty(l.qty, l.unit_code)}</span>
                              <span className="hidden pt-0.5 text-right text-table tabular-nums text-(--ink) @3xl:block">{money(l.unit_price, cur)}</span>
                              <span className="hidden pt-0.5 text-right text-table tabular-nums text-(--ink) @3xl:block">{Number(l.discount_pct) > 0 ? `${Number(l.discount_pct)}%` : "—"}</span>
                            </>
                          )}
                          <div className="flex items-center justify-between gap-3 @3xl:contents">
                            <p className={cn("text-right text-table tabular-nums text-(--ink)", editable ? "@3xl:pt-2" : "@3xl:pt-0.5")}>
                              <span className="mr-1.5 text-xs text-(--ink-muted) @3xl:hidden">{tr("Importe")}</span>
                            <span className="font-medium">{money(a.total, cur)}</span>
                              {a.dis > 0 && <span className="block text-xs text-(--ink-muted)">−{money(a.dis, cur)}</span>}
                            </p>
                            <div className="flex justify-end @3xl:pt-0.5">
                              {editable && (
                                <MoreMenu label={tr("Opciones de {name}", { name: l.description || tr("la línea") })}>
                                  {() => (
                                    <>
                                      {l.line_kind === "piedra" && canSeeStock && <MenuItem onClick={() => setSlabsFor(i)}>{tr("Elegir placas")}</MenuItem>}
                                      <MenuItem onClick={() => setOpenLine(openLine === i ? null : i)}>{openLine === i ? tr("Cerrar opciones de impresión") : tr("Opciones de impresión y Compras")}</MenuItem>
                                      <MenuSeparator />
                                      <MenuItem tone="danger" onClick={() => change(() => setLines((ls) => ls.filter((_, j) => j !== i)))}>{tr("Quitar línea")}</MenuItem>
                                    </>
                                  )}
                                </MoreMenu>
                              )}
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {editable && (
                <div className="flex flex-wrap items-center gap-2 border-t border-(--border-card) px-5 py-3.5">
                  <div className="w-full max-w-md">
                    <Combobox
                      label={tr("Agregar producto")}
                      placeholder={tr("+ Agregar producto del catálogo…")}
                      searchable
                      value={adding}
                      onChange={addProduct}
                      options={products.map((p) => ({ value: p.id, label: p.name, hint: p.sku, keywords: `${p.sku} ${p.name}` }))}
                    />
                  </div>
                  <Button size="sm" variant="ghost" onClick={addFree}>{tr("+ Concepto libre")}</Button>
                </div>
              )}
            </section>

            {/* Notas */}
            <section className={cn(CARD, "grid gap-4 p-5 sm:grid-cols-2")}>
              {editable ? (
                <>
                  <Field label={tr("Notas para el cliente")} htmlFor="q-notes" hint={tr("Salen en la cotización.")}>
                    <Textarea id="q-notes" rows={4} {...hd("notes")} />
                  </Field>
                  <Field label={tr("Notas internas")} htmlFor="q-inotes" hint={tr("No salen en la cotización.")}>
                    <Textarea id="q-inotes" rows={4} {...hd("internal_notes")} />
                  </Field>
                </>
              ) : (
                <>
                  <DocField label={tr("Notas para el cliente")}><span className="whitespace-pre-line text-table font-normal">{quote.notes || "—"}</span></DocField>
                  <DocField label={tr("Notas internas")}><span className="whitespace-pre-line text-table font-normal">{quote.internal_notes || "—"}</span></DocField>
                </>
              )}
            </section>

            {/* Próximo paso (Agenda del deal ligada a esta cotización) */}
            {quote.deal_id && !["reemplazada", "cancelada", "rechazada", "aceptada"].includes(quote.status) && (
              <DocNextStep
                dealId={quote.deal_id}
                dealCode={quote.deals?.code}
                doc={{ type: "cotizacion", id: quote.id, label: tr("Cotización {folio}", { folio: quote.folio }) }}
                status={quote.status}
                today={today}
                canEdit={canEdit}
                realtimeTopic={taskTopic}
              />
            )}

            {canEdit && quote.status === "borrador" && !quote.sent_at && (
              <div className="flex justify-end">
                <HoldButton disabled={pending} onConfirm={removeDraft} doneLabel={tr("Eliminado")}>{tr("Mantén para eliminar el borrador")}</HoldButton>
              </div>
            )}
          </div>
        </DocColumn>
        <DocColumn sticky>
          {/* Resumen: cifras en vivo mientras se edita; se queda a la vista al bajar */}
          <aside className={cn(CARD, "p-5 max-lg:order-2")}>
            <h2 className="mb-4 text-base font-medium text-(--ink)">{tr("Resumen")}</h2>
            <Totals
              rows={[
                { key: "sub", label: tr("Subtotal"), value: money(totals.sub, cur) },
                ...(totals.dis > 0 ? [{ key: "dis", label: tr("Descuento"), value: `−${money(totals.dis, cur)}`, kind: "muted" as const }] : []),
                { key: "tax", label: taxName, value: money(totals.tax, cur) },
                { key: "total", label: `${tr("Total")} ${cur}`, value: money(totals.total, cur), kind: "total" as const },
              ]}
            />
            {profit && (
              <>
                <p className="mb-2 mt-4 text-xs text-(--ink-muted)">{tr("Rentabilidad · solo con permiso de ver costos")}</p>
                <Totals
                  rows={[
                    { key: "cost", label: tr("Costo final"), value: money(profit.cost, cur) },
                    { key: "profit", label: tr("Rentabilidad ({m})", { m: pct(profit.margin) }), value: money(profit.profit, cur) },
                    { key: "com", label: tr("Comisión estimada ({p})", { p: pct(commissionPct) }), value: money(profit.commission, cur) },
                    { key: "net", label: tr("Queda para MAYA"), value: money(profit.net, cur), kind: "total" as const },
                  ]}
                />
                {profit.missing > 0 && <p className="mt-2 text-xs text-(--ink-muted)">{profit.missing === 1 ? tr("1 línea sin costo no entra en la rentabilidad.") : tr("{n} líneas sin costo no entran en la rentabilidad.", { n: profit.missing })}</p>}
              </>
            )}
            {belowCount > 0 && (
              <div className="mt-4">
                <Notice tone="warning" title={belowCount === 1 ? tr("1 línea debajo del precio mínimo") : tr("{n} líneas debajo del precio mínimo", { n: belowCount })}>
                  {tr("Se puede guardar y enviar; Gerencia lo ve en la cotización.")}
                </Notice>
              </div>
            )}
            {(quote.approved_by || (totals.needsApproval && editable)) && (
              <p className="mt-4 text-xs text-(--ink-muted)">
                {quote.approved_by ? tr("Descuento aprobado por {approved_by}. ", { approved_by: people[quote.approved_by] ?? "—" }) : ""}
                {totals.needsApproval && editable ? tr("Algún descuento pasa de {discountMax}%: se pedirá aprobación. ", { discountMax: discountMax }) : ""}
              </p>
            )}
          </aside>
        </DocColumn>
      </DocColumns>

      <SaveBar changes={dirty && editable} onSave={() => save()} onDiscard={discard} saving={pending} saveLabel={tr("Guardar cotización")} />

      {duplicating && (
        <Dialog
          open
          onClose={() => setDuplicating(false)}
          title={tr("Duplicar como nueva versión")}
          description={tr("La copia queda en borrador con los mismos conceptos; revisa los precios antes de enviarla.")}
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDuplicating(false)}>{tr("Cancelar")}</Button>
              <Button disabled={pending} onClick={duplicate}>{tr("Crear versión")}</Button>
            </div>
          }
        >
          <Field label={tr("Moneda de la copia")} htmlFor="q-dup-cur">
            <Select id="q-dup-cur" value={dupCurrency} onChange={(e) => setDupCurrency(e.target.value)}>
              <option value="MXN">{tr("MXN")}</option>
              <option value="USD">{tr("USD")}</option>
            </Select>
          </Field>
        </Dialog>
      )}

      {slabsFor !== null && lines[slabsFor] && (
        <SlabPicker
          userId={userId}
          line={lines[slabsFor]}
          onClose={() => setSlabsFor(null)}
          editable={editable}
          onDone={(ids, qty) => {
            setLine(slabsFor, { stock_unit_ids: ids, ...(ids.length ? { qty: Math.round(qty * 100) / 100 } : {}) });
            setSlabsFor(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * Placas exactas que eligió el cliente: disponibles y recibidas, más las que apartó quien cotiza (al aceptar, su
 * apartado pasa al pedido). La cantidad de la línea = suma de sus m².
 */
function SlabPicker({ line, editable, userId, onClose, onDone }: { line: QuoteLine; editable: boolean; userId: string; onClose: () => void; onDone: (ids: string[], qty: number) => void }) {
  const tr = useTr(ERP_SALES);
  const [slabs, setSlabs] = useState<Slab[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set(line.stock_unit_ids));
  useEffect(() => {
    if (!line.product_id) return void setSlabs([]);
    realtimeClient()
      .from("v_stock_units")
      .select("id, serial, block, bundle, length_cm, width_cm, qty_on_hand, location_code, status, hold_by, hold_customer")
      .eq("product_id", line.product_id)
      .eq("logistics_status", "recibida")
      .neq("condition_status", "baja")
      .gt("qty_on_hand", 0)
      .order("serial")
      .then(({ data }) => {
        const rows = (data ?? []) as Slab[];
        setSlabs(rows.filter((r) => r.status === "disponible" || (r.status === "apartada" && r.hold_by === userId) || line.stock_unit_ids.includes(r.id)));
      });
  }, [line.product_id, line.stock_unit_ids, userId]);
  const qty = (slabs ?? []).filter((s) => sel.has(s.id)).reduce((a, s) => a + Number(s.qty_on_hand), 0);
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("Placas que eligió el cliente")}
      description={tr("{description} · se apartan al aceptar la cotización", { description: line.description })}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-sm tabular-nums">{sel.size} placas · {formatQty(qty, line.unit_code)}</span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{tr("Cerrar")}</Button>
            {editable && <Button onClick={() => onDone([...sel], qty)}>{tr("Usar estas placas")}</Button>}
          </div>
        </div>
      }
    >
      {slabs === null ? (
        <p className="text-sm text-(--ink-muted)">{tr("Cargando placas…")}</p>
      ) : !slabs.length ? (
        <p className="text-sm text-(--ink-muted)">{tr("No hay placas disponibles ni apartadas por ti de este material.")}</p>
      ) : (
        <ul className="divide-y divide-(--border-card) rounded-2xl border border-(--border-card)">
          {slabs.map((s) => (
            <li key={s.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-(--surface-subtle)">
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sel.has(s.id)}
                  onChange={(e) => setSel((x) => { const n = new Set(x); if (e.target.checked) n.add(s.id); else n.delete(s.id); return n; })}
                />
                <span className="font-mono text-xs">{s.serial}</span>
                {s.status === "apartada" && <Badge tone="warning" className="px-2 py-0 text-xs">Tu apartado · {s.hold_customer ?? "—"}</Badge>}
                <span className="text-xs text-(--ink-muted)">{[s.block && `Bloque ${s.block}`, s.bundle && `Bundle ${s.bundle}`, s.location_code].filter(Boolean).join(" · ")}</span>
                <span className="ml-auto text-xs tabular-nums">{formatDims(s.length_cm, s.width_cm)} · {formatQty(s.qty_on_hand, line.unit_code)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
