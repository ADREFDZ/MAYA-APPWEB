"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, Checkbox, Combobox, Dialog, Field, Input, Select, Textarea, cn, useConfirm, useToast } from "@/components/ui";
import { realtimeClient } from "@/lib/realtime";
import { DocNextStep } from "@/components/crm/agenda/doc-next-step";
import { Notice, NoticeStack } from "@/components/ui";
import { formatDims, formatQty } from "@/lib/erp/inventory";
import { approveQuote, closeQuote, deleteDraftQuote, createQuote, markQuoteSent, saveQuote, submitQuote } from "../../actions";
import { acceptQuote } from "../../orders-actions";
import { FULFILLMENT_LABEL, PROJECT_TYPE_LABEL, SEGMENT_LABEL } from "../../orders-shared";
import { LINE_KIND_LABEL, QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, lineAmounts, money, type LineKind, type QuoteLine, type QuoteRow } from "../../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";

export type ProductOpt = { id: string; sku: string; name: string; unit_code: string; product_type: string; stock_kind: string; prices: Record<string, number>; special: Record<string, number> };
type Slab = { id: string; serial: string; block: string | null; bundle: string | null; length_cm: number | null; width_cm: number | null; qty_on_hand: number; location_code: string | null; status: string; hold_by: string | null; hold_customer: string | null };

const kindFor = (p: ProductOpt): LineKind =>
  p.stock_kind === "sobre_pedido" ? "sobre_pedido" : p.product_type === "accesorio" || p.product_type === "tarja" ? "accesorio" : "piedra";

export function QuoteEditor({
  quote,
  initialLines,
  products,
  units,
  taxes,
  terms,
  contacts,
  siblings,
  people,
  discountMax,
  canEdit,
  canApprove,
  canSeeStock,
  order,
  taskTopic,
  userId,
  addUnitIds = [],
}: {
  quote: QuoteRow;
  initialLines: QuoteLine[];
  products: ProductOpt[];
  units: string[];
  taxes: { code: string; name: string; rate: number }[];
  terms: { code: string; name: string }[];
  contacts: { id: string; name: string }[];
  siblings: { id: string; folio: string; status: string; currency_code: string }[];
  people: Record<string, string>;
  discountMax: number;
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
  const confirm = useConfirm();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [lines, setLines] = useState<QuoteLine[]>(initialLines);
  const [head, setHead] = useState({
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
    const ok = await confirm({
      title: tr("¿Eliminar el borrador {folio}?", { folio: quote.folio }),
      body: tr("Solo se eliminan borradores que nunca se enviaron. No se puede deshacer."),
      confirmLabel: tr("Eliminar"),
      tone: "danger",
    });
    if (!ok) return;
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

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-2xl font-semibold tracking-tight text-(--ink) sm:text-3xl">{quote.folio}</h1>
            <Badge tone={QUOTE_STATUS_TONE[quote.status]}>{tl(QUOTE_STATUS_LABEL[quote.status])}</Badge>
          </div>
          <p className="mt-1 text-sm text-(--ink-muted)">
            <Link href={`/crm/cuentas/${quote.account_id}`} className="font-medium text-(--ink) hover:underline">{customer}</Link>
            {" · "}
            <Link href={`/crm/deals?deal=${quote.deal_id}`} className="hover:underline">Deal {quote.deals?.code} {quote.deals?.name}</Link>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href={`/imprimir/cotizacion/${quote.id}`} target="_blank" rel="noreferrer" className="rounded-full border border-(--border-card) px-3 py-1.5 text-xs font-medium text-(--ink) hover:bg-(--surface-subtle)">{tr("Imprimir / PDF")}</a>
          {siblings.length > 1 && (
            <Select aria-label={tr("Otras versiones")} value={quote.id} onChange={(e) => router.push(`/erp/sales/cotizaciones/${e.target.value}`)} className="h-9 w-48 text-xs">
              {siblings.map((s) => <option key={s.id} value={s.id}>{s.folio} · {s.currency_code}</option>)}
            </Select>
          )}
          {canEdit && (
            <div className="flex items-center gap-1">
              <Select aria-label={tr("Moneda de la copia")} value={dupCurrency} onChange={(e) => setDupCurrency(e.target.value)} className="h-9 w-20 text-xs">
                <option value="MXN">{tr("MXN")}</option>
                <option value="USD">{tr("USD")}</option>
              </Select>
              <Button variant="secondary" size="sm" disabled={pending} onClick={duplicate}>{tr("Duplicar como nueva versión")}</Button>
            </div>
          )}
        </div>
      </div>

      <NoticeStack>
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
                  <Button size="sm" disabled={pending} onClick={() => run(() => approveQuote(quote.id, true, decision), "Descuento aprobado")}>
                    {tr("Aprobar")}
                  </Button>
                </>
              ) : undefined
            }
          >
            Hay un descuento mayor a {discountMax}%: lo aprueba Gerencia de ventas o Dirección.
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
          <Notice tone="warning" title={tr("Venció el {expiry_date}", { expiry_date: quote.expiry_date ?? "" })}>
            {tr("Para aceptarla, duplícala como nueva versión y revisa los precios.")}
          </Notice>
        )}
        {quote.status === "reemplazada" && (
          <Notice tone="info" title={tr("Otra versión fue aceptada")}>
            {tr("Esta queda como historial y ya no se puede aceptar.")}
          </Notice>
        )}
        {!editable && quote.status !== "por_aprobar" && quote.status !== "aprobada" && quote.status !== "reemplazada" && (
          <Notice tone="info" title={tr("Esta cotización ya no se edita")}>
            {tr("Para cambiar algo, duplícala como nueva versión.")}
          </Notice>
        )}
      </NoticeStack>

      {/* Datos */}
      <section className="grid gap-3 rounded-2xl border border-(--border-card) p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={tr("Moneda")} htmlFor="q-cur" hint={tr("Cambiarla no convierte los precios: para otra moneda usa «Duplicar».")}>
          <Select id="q-cur" value={head.currency_code} disabled={!editable} onChange={(e) => change(() => setHead((h) => ({ ...h, currency_code: e.target.value })))}>
            <option value="MXN">{tr("MXN")}</option>
            <option value="USD">{tr("USD")}</option>
          </Select>
        </Field>
        <Field label={tr("IVA")} htmlFor="q-tax">
          <Select id="q-tax" value={head.tax_code} disabled={!editable} onChange={(e) => change(() => setHead((h) => ({ ...h, tax_code: e.target.value })))}>
            {taxes.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
          </Select>
        </Field>
        <Field label={tr("Condiciones de pago")} htmlFor="q-terms">
          <Select id="q-terms" value={head.payment_terms_code} disabled={!editable} onChange={(e) => change(() => setHead((h) => ({ ...h, payment_terms_code: e.target.value })))}>
            <option value="">—</option>
            {terms.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
          </Select>
        </Field>
        <Field label={tr("Contacto")} htmlFor="q-contact">
          <Select id="q-contact" value={head.contact_id} disabled={!editable} onChange={(e) => change(() => setHead((h) => ({ ...h, contact_id: e.target.value })))}>
            <option value="">—</option>
            {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label={tr("Obra (job name)")} htmlFor="q-job" className="sm:col-span-2">
          <Input id="q-job" maxLength={200} {...hd("project_name")} />
        </Field>
        <Field label={tr("OC del cliente")} htmlFor="q-po"><Input id="q-po" maxLength={80} {...hd("customer_po")} /></Field>
        <Field label={tr("Vence")} htmlFor="q-exp" hint={tr("Vacío = sin vencimiento.")}><Input id="q-exp" type="date" {...hd("expiry_date")} /></Field>
        <Field label={tr("Entrega")} htmlFor="q-ful">
          <Select id="q-ful" {...hd("fulfillment_type")}>{Object.entries(FULFILLMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <Field label={tr("Tipo de proyecto")} htmlFor="q-ptype">
          <Select id="q-ptype" {...hd("project_type")}>{Object.entries(PROJECT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <Field label={tr("Segmento")} htmlFor="q-seg">
          <Select id="q-seg" {...hd("end_use_segment")}><option value="">—</option>{Object.entries(SEGMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <Field label={tr("Vendedor 2")} htmlFor="q-rep2">
          <Select id="q-rep2" {...hd("secondary_owner_id")}><option value="">—</option>{Object.entries(people).sort((a, b) => a[1].localeCompare(b[1], "es")).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</Select>
        </Field>
        {head.fulfillment_type !== "recoge" && (
          <Field label={tr("Enviar a")} htmlFor="q-ship" className="sm:col-span-2 lg:col-span-4"><Input id="q-ship" maxLength={500} {...hd("ship_to")} /></Field>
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

      {/* Líneas */}
      <section className="space-y-2">
        <div className="overflow-x-auto rounded-2xl border border-(--border-card)">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="bg-(--surface-subtle) text-xs text-(--ink-muted)">
              <tr>
                <th className="px-3 py-2 text-left font-medium">{tr("Concepto")}</th>
                <th className="w-28 px-3 py-2 text-right font-medium">{tr("Cantidad")}</th>
                <th className="w-32 px-3 py-2 text-right font-medium">Precio ({cur})</th>
                <th className="w-24 px-3 py-2 text-right font-medium">{tr("Desc. %")}</th>
                <th className="w-32 px-3 py-2 text-right font-medium">{tr("Importe")}</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-(--border-card)">
              {lines.map((l, i) => {
                const a = lineAmounts(l);
                const p = l.product_id ? productById.get(l.product_id) : null;
                const over = Number(l.discount_pct) > discountMax;
                return (
                  <tr key={i} className="align-top">
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <Badge className="shrink-0 px-2 py-0 text-[10px]">{tl(LINE_KIND_LABEL[l.line_kind])}</Badge>
                        <Input aria-label={tr("Descripción")} value={l.description} disabled={!editable} onChange={(e) => setLine(i, { description: e.target.value })} className="h-8 text-sm" />
                      </div>
                      <p className="mt-1 text-xs text-(--ink-muted)">
                        {p ? `${p.sku} · ` : ""}{l.unit_code === "M2" ? "m²" : l.unit_code}
                        {l.line_kind === "piedra" && canSeeStock && (
                          <>
                            {" · "}
                            <button type="button" onClick={() => setSlabsFor(i)} className="font-medium text-(--ink) underline">
                              {l.stock_unit_ids.length ? `${l.stock_unit_ids.length} placas elegidas` : "Elegir placas"}
                            </button>
                          </>
                        )}
                        {l.notes ? ` · ${l.notes}` : ""}
                        {l.sold_as && tr(" · Se imprime como se escribió")}
                        {l.hide_line && tr(" · No se imprime")}
                        {l.purchasing_note && ` · Compras: ${l.purchasing_note}`}
                        {" · "}
                        <button type="button" onClick={() => setOpenLine(openLine === i ? null : i)} className="underline">{openLine === i ? tr("Cerrar opciones") : "Opciones"}</button>
                      </p>
                      {openLine === i && (
                        <div className="mt-2 flex flex-wrap items-center gap-4 rounded-xl bg-(--surface-subtle) px-3 py-2 text-xs">
                          <Checkbox label={tr("Imprimir la descripción escrita (Sold as)")} checked={l.sold_as} disabled={!editable} onChange={(e) => setLine(i, { sold_as: e.target.checked })} />
                          <Checkbox label={tr("No imprimir esta línea")} checked={l.hide_line} disabled={!editable} onChange={(e) => setLine(i, { hide_line: e.target.checked })} />
                          <Input aria-label={tr("Nota para Compras")} placeholder={tr("Nota para Compras (proveedor, medidas a pedir…)")} maxLength={300} value={l.purchasing_note ?? ""} disabled={!editable} onChange={(e) => setLine(i, { purchasing_note: e.target.value || null })} className="h-8 max-w-md text-xs" />
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <Input aria-label={tr("Cantidad")} type="number" inputMode="decimal" min="0" step="0.01" value={l.qty} disabled={!editable || l.stock_unit_ids.length > 0} onChange={(e) => setLine(i, { qty: e.target.value as unknown as number })} className="h-8 text-right tabular-nums" />
                    </td>
                    <td className="px-3 py-2">
                      <Input aria-label={tr("Precio")} type="number" inputMode="decimal" min="0" step="0.01" value={l.unit_price} disabled={!editable} onChange={(e) => setLine(i, { unit_price: e.target.value as unknown as number })} className="h-8 text-right tabular-nums" />
                    </td>
                    <td className="px-3 py-2">
                      <Input aria-label={tr("Descuento")} type="number" inputMode="decimal" min="0" max="100" step="0.5" value={l.discount_pct} disabled={!editable} onChange={(e) => setLine(i, { discount_pct: e.target.value as unknown as number })} className={cn("h-8 text-right tabular-nums", over && "border-warning")} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {money(a.total, cur)}
                      {a.dis > 0 && <span className="block text-xs text-(--ink-muted)">−{money(a.dis, cur)}</span>}
                    </td>
                    <td className="px-1 py-2 text-center">
                      {editable && (
                        <button type="button" aria-label={tr("Quitar línea")} onClick={() => change(() => setLines((ls) => ls.filter((_, j) => j !== i)))} className="rounded-full px-2 py-1 text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-danger">✕</button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!lines.length && (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-sm text-(--ink-muted)">{tr("Agrega materiales, accesorios u otros conceptos.")}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {editable && (
          <div className="flex flex-wrap items-center gap-2">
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

      {/* Notas y totales */}
      <section className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Notas para el cliente")} htmlFor="q-notes">
            <Textarea id="q-notes" value={head.notes} disabled={!editable} onChange={(e) => change(() => setHead((h) => ({ ...h, notes: e.target.value })))} />
          </Field>
          <Field label={tr("Notas internas")} htmlFor="q-inotes" hint={tr("No salen en la cotización.")}>
            <Textarea id="q-inotes" value={head.internal_notes} disabled={!editable} onChange={(e) => change(() => setHead((h) => ({ ...h, internal_notes: e.target.value })))} />
          </Field>
        </div>
        <dl className="space-y-1.5 rounded-2xl border border-(--border-card) p-4 text-sm tabular-nums">
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{tr("Subtotal")}</dt><dd>{money(totals.sub, cur)}</dd></div>
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{tr("Descuento")}</dt><dd>−{money(totals.dis, cur)}</dd></div>
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{tr("Sin IVA")}</dt><dd>{money(totals.base, cur)}</dd></div>
          <div className="flex justify-between"><dt className="text-(--ink-muted)">{taxes.find((t) => t.code === head.tax_code)?.name ?? "IVA"}</dt><dd>{money(totals.tax, cur)}</dd></div>
          <div className="flex justify-between border-t border-(--border-card) pt-2 text-base font-semibold"><dt>Total {cur}</dt><dd>{money(totals.total, cur)}</dd></div>
        </dl>
      </section>

      {/* Acciones */}
      <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-between gap-2 border-t border-(--border-card) bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <p className="text-xs text-(--ink-muted)">
          {quote.approved_by ? tr("Descuento aprobado por {approved_by}. ", { approved_by: people[quote.approved_by] ?? "—" }) : ""}
          {totals.needsApproval && editable ? tr("Algún descuento pasa de {discountMax}%: se pedirá aprobación. ", { discountMax: discountMax }) : ""}
          {dirty ? tr("Hay cambios sin guardar.") : ""}
        </p>
        <div className="flex flex-wrap gap-2">
          {canEdit && quote.status === "borrador" && !quote.sent_at && (
            <Button variant="danger" size="sm" disabled={pending} onClick={removeDraft}>{tr("Eliminar borrador")}</Button>
          )}
          {canEdit && ["borrador", "por_aprobar", "aprobada"].includes(quote.status) && (
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => closeQuote(quote.id, "cancelada"), tr("Cotización cancelada"))}>{tr("Cancelar cotización")}</Button>
          )}
          {canEdit && quote.status === "enviada" && (
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => closeQuote(quote.id, "rechazada"), tr("Marcada como rechazada por el cliente"))}>{tr("El cliente la rechazó")}</Button>
          )}
          {editable && <Button variant="secondary" size="sm" disabled={pending || !dirty} onClick={() => save()}>{tr("Guardar")}</Button>}
          {editable && quote.status !== "aprobada" && (
            <Button size="sm" disabled={pending || !lines.length} onClick={submit}>{totals.needsApproval ? tr("Pedir aprobación") : tr("Lista para enviar")}</Button>
          )}
          {canEdit && ["aprobada", "enviada"].includes(quote.status) && !dirty && !order && (
            <Button size="sm" variant={quote.status === "enviada" ? "primary" : "secondary"} disabled={pending || provisional} title={provisional ? tr("Primero cambia al cliente real") : undefined} onClick={accept}>{tr("El cliente la aceptó: crear pedido")}</Button>
          )}
          {order && <Button size="sm" variant="secondary" onClick={() => router.push(`/erp/sales/pedidos/${order.id}`)}>Ver pedido {order.folio}</Button>}
          {canEdit && quote.status === "aprobada" && !dirty && (
            <Button size="sm" disabled={pending} onClick={() => run(() => markQuoteSent(quote.id), tr("Marcada como enviada; el deal pasó a «Cotización enviada»"))}>{tr("Marcar como enviada")}</Button>
          )}
        </div>
      </div>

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
                {s.status === "apartada" && <Badge tone="warning" className="px-2 py-0 text-[10px]">Tu apartado · {s.hold_customer ?? "—"}</Badge>}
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
