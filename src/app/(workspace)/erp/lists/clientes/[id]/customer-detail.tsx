"use client";

import { DuplicateHint } from "@/components/crm/duplicate-hint";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, Field, Input, cn, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { BackLink } from "@/components/layout/back-link";
import { formatDims, formatQty } from "@/lib/erp/inventory";
import { QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, money, type QuoteRow } from "../../../sales/shared";
import { FULFILLMENT_LABEL, ORDER_STATUS_LABEL, ORDER_STATUS_TONE, PROJECT_TYPE_LABEL, SEGMENT_LABEL, orderBalance, type OrderRow } from "../../../sales/orders-shared";
import { addContact, addCustomerNote } from "../actions";
import { AccountActions } from "@/components/crm/account-actions";
import { ContactEditButton } from "@/components/crm/contact-edit";
import { DOC_DELIVERY_LABEL, PRICE_LEVELS, formatAddress, pickAddress, type Address, type CustomerRow } from "../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import { dateFormat } from "@/lib/i18n/format";

export type Contact = { id: string; first_name: string; last_name: string | null; job_title: string | null; email: string | null; phone_e164: string | null; whatsapp_e164: string | null; is_primary: boolean };
export type Note = { id: string; body: string; created_at: string; created_by: string | null };
export type Balance = { currency_code: string; open_orders: number; open_orders_total: number; deposits: number; open_balance: number; last_order_at: string | null };
export type DealRow = { id: string; code: string; name: string; stage: string; value_mxn: number | null; value_usd: number | null; owner_id: string | null; updated_at: string };
export type SpecialPrice = { id: string; currency_code: string; unit_code: string; price: number; valid_from: string; valid_to: string | null; products: { sku: string; name: string } | null };
export type AllocatedRow = { id: string; order_id: string; folio: string; serial: string; product_name: string; sku: string; length_cm: number | null; width_cm: number | null; qty_on_hand: number; unit_code: string; location_code: string | null };

const dateFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" });
const noteFmt = dateFormat({ day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
const fmtDate = (d: string) => dateFmt.format(new Date(d.length === 10 ? `${d}T12:00:00` : d));
const STAGE: Record<string, string> = { cotizacion_solicitada: "Cot. solicitada", cotizacion_enviada: "Cot. enviada", en_negociacion: "En negociación", en_pausa: "En pausa", ganada: "Ganado", perdida: "Perdido" };

type Tab = "contactos" | "precios" | "asignado" | "oportunidades" | "cotizaciones" | "pedidos";

export function CustomerDetail({
  customer: c,
  addresses,
  contacts,
  notes,
  balances,
  deals,
  quotes,
  orders,
  special,
  allocated,
  people,
  terms,
  parent,
  userId,
  accountsTopic,
  canEdit,
  canDelete,
  canArchive,
  canAddContact,
  canSeeCredit,
}: {
  customer: CustomerRow;
  addresses: Address[];
  contacts: Contact[];
  notes: Note[];
  balances: Balance[];
  deals: DealRow[];
  quotes: QuoteRow[];
  orders: OrderRow[];
  special: SpecialPrice[];
  allocated: AllocatedRow[];
  people: Record<string, string>;
  terms: Record<string, string>;
  parent: { id: string; name: string } | null;
  userId: string;
  accountsTopic: string;
  canEdit: boolean;
  canDelete: boolean;
  canArchive: boolean;
  canAddContact: boolean;
  canSeeCredit: boolean;
}) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [tab, setTab] = useState<Tab>("contactos");
  const [note, setNote] = useState("");
  const [stale, setStale] = useState(false);
  const own = useRef(0);
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("Tú") : (people[id] ?? "—"));
  const bill = pickAddress(addresses, "fiscal");
  const ship = pickAddress(addresses, "entrega");
  const primary = contacts.find((x) => x.is_primary) ?? contacts[0];
  const openOrders = orders.filter((o) => ["por_confirmar", "confirmado"].includes(o.status));
  const lastOrder = balances.map((b) => b.last_order_at).filter(Boolean).sort().at(-1) ?? null;

  // Tiempo real: cambios de la cuenta y notas nuevas de esta ficha.
  useRealtime<Record<string, unknown>>(
    [`crm:account:${c.id}`, accountsTopic],
    ({ record }) => {
      if (record && record.id && record.id !== c.id) return; // otra cuenta del mismo canal
      if (Date.now() - own.current > 4000) setStale(true);
      router.refresh();
    },
    { onResync: () => router.refresh() },
  );

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string, after?: () => void) =>
    start(async () => {
      own.current = Date.now();
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? tr("No se pudo."));
      toast.ok(okMsg);
      after?.();
      router.refresh();
    });

  const tabs: [Tab, string, number][] = [
    ["contactos", "Contactos", contacts.length],
    ["precios", "Precios especiales", special.length],
    ["asignado", "Asignado", allocated.length],
    ["oportunidades", "Oportunidades", deals.length],
    ["cotizaciones", "Cotizaciones", quotes.length],
    ["pedidos", "Pedidos abiertos", openOrders.length],
  ];

  return (
    <div className="space-y-5">
      <BackLink fallback="/erp/lists/clientes" fallbackLabel="Clientes" />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-(--ink-muted)">{tr("Ficha del cliente")}</p>
        <div className="flex flex-wrap gap-2">
          {!c.is_active && <Badge tone="warning">{tr("Archivado")}</Badge>}
          {/* Editar, eliminar (solo sin historia) y archivar (solo gerencia/admin) — ADR-059 */}
          <AccountActions accountId={c.id} name={c.trade_name || c.legal_name} isActive={c.is_active} canEdit={canEdit} canDelete={canDelete} canArchive={canArchive} />
        </div>
      </div>

      {stale && <Alert tone="info">{tr("Otra persona actualizó este cliente; ya ves la versión más reciente.")}</Alert>}
      {c.sales_lock_note && <Alert tone="danger">Ventas bloqueadas: {c.sales_lock_note}</Alert>}
      {c.credit_blocked && <Alert tone="danger">{tr("Crédito retenido. Revisa con Crédito y cobranza antes de vender a crédito.")}</Alert>}
      {c.sales_alert_note && <Alert tone="warning">{c.sales_alert_note}</Alert>}
      {!c.is_active && <Alert tone="info">{tr("Cliente inactivo.")}</Alert>}

      <div className="grid gap-5 xl:grid-cols-[1fr_300px]">
        <div className="space-y-5">
          {/* Cabecera como SPS */}
          <section className="rounded-2xl border border-(--border-card) p-4">
            <h1 className="text-2xl font-semibold tracking-tight text-(--ink)">
              {c.trade_name || c.legal_name}
              {c.customer_number && <span className="ml-2 font-mono text-lg text-(--ink-muted)">({c.customer_number})</span>}
            </h1>
            {c.trade_name && c.trade_name !== c.legal_name && <p className="text-xs text-(--ink-muted)">NOMBRE IMPRESO: {c.legal_name}</p>}
            {parent && <p className="text-xs text-(--ink-muted)">{tr("Cliente padre:")} <Link href={`/erp/lists/clientes/${parent.id}`} className="underline">{parent.name}</Link></p>}
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
              <Fact label={tr("Nivel de precio")} value={PRICE_LEVELS[c.price_level] ?? c.price_level} />
              <Fact label={tr("Ubicación")} value={c.branches?.code ?? "—"} />
              <Fact label={tr("Tipo")} value={c.account_types?.name ?? "—"} />
              <Fact label={tr("Días de gracia")} value={String(c.hold_days)} />
              <Fact label={tr("Condiciones de pago")} value={c.payment_terms_code ? (terms[c.payment_terms_code] ?? c.payment_terms_code) : "—"} />
              <Fact label={tr("IVA")} value={c.tax_exempt ? "Exento" : (c.tax_code ?? "IVA16")} />
            </dl>
          </section>

          {/* Direcciones, contacto, ventas, contabilidad */}
          <section className="grid gap-4 rounded-2xl border border-(--border-card) p-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <Block title={tr("Dirección")}>
              <p className="text-(--ink-muted)">{tr("Facturar a:")}</p>
              {formatAddress(bill).map((l) => <p key={`b${l}`}>{l}</p>)}
              {!bill && <p>—</p>}
              <p className="mt-2 text-(--ink-muted)">{tr("Enviar a:")}</p>
              {formatAddress(ship).map((l) => <p key={`s${l}`}>{l}</p>)}
              {!ship && <p>—</p>}
            </Block>
            <Block title={tr("Contacto")}>
              {primary ? (
                <>
                  <p className="font-medium">{[primary.first_name, primary.last_name].filter(Boolean).join(" ")}</p>
                  {primary.job_title && <p className="text-(--ink-muted)">{primary.job_title}</p>}
                  {primary.phone_e164 && <p>{primary.phone_e164}</p>}
                  {primary.email && <p className="truncate">{primary.email}</p>}
                </>
              ) : (
                <p>—</p>
              )}
              <div className="mt-2 space-y-0.5">
                {c.phone_e164 && <p>T: {c.phone_e164}</p>}
                {c.mobile && <p>C: {c.mobile}</p>}
                {c.email && <p className="truncate">{c.email}</p>}
              </div>
            </Block>
            <Block title={tr("Ventas")}>
              <Row k="Vendedor 1" v={name(c.owner_id)} />
              <Row k="Vendedor 2" v={name(c.secondary_owner_id)} />
              <Row k="Project manager" v={name(c.project_manager_id)} />
              <Row k={tr("Cliente desde")} v={c.customer_since ? fmtDate(c.customer_since) : "—"} />
              <Row k="Segmento" v={c.end_use_segment ? tl(SEGMENT_LABEL[c.end_use_segment]) : "—"} />
              <Row k="Proyecto" v={tl(PROJECT_TYPE_LABEL[c.default_project_type])} />
              <Row k="Entrega" v={tl(FULFILLMENT_LABEL[c.default_fulfillment])} />
              {c.referred_by && <Row k={tr("Referido por")} v={c.referred_by} />}
            </Block>
            <Block title={tr("Contabilidad")}>
              <Row k="Cargos moratorios" v={c.finance_charges ? tr("Sí") : "No"} />
              <Row k="Moneda" v={c.preferred_currency} />
              <Row k="RFC" v={c.rfc ?? "—"} />
              <Row k={tr("Régimen / uso CFDI")} v={[c.tax_regime, c.cfdi_use].filter(Boolean).join(" · ") || "—"} />
              <Row k="OC obligatoria" v={c.po_required ? tr("Sí") : "No"} />
              <Row k={tr("Documentos por")} v={c.doc_delivery ? tl(DOC_DELIVERY_LABEL[c.doc_delivery]) : "—"} />
              <p className="mt-1 text-(--ink-muted)">{lastOrder ? `Último pedido: ${fmtDate(lastOrder)}` : tr("Sin pedidos todavía.")}</p>
            </Block>
          </section>

          {/* Notas internas */}
          <section className="space-y-2 rounded-2xl border border-(--border-card) p-4">
            <p className="text-xs font-medium text-(--ink-muted)">{tr("Notas internas")}</p>
            {notes.length > 0 && (
              <ul className="space-y-1 rounded-xl bg-warning/5 px-3 py-2 text-xs">
                {notes.map((n) => <li key={n.id}><span className="text-(--ink-muted)">{name(n.created_by)} {noteFmt.format(new Date(n.created_at))}:</span> {n.body}</li>)}
              </ul>
            )}
            <div className="flex gap-2">
              <Input aria-label={tr("Agregar nota interna")} placeholder={tr("Agregar nota interna…")} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className="h-9 text-sm" />
              <Button size="sm" variant="secondary" disabled={pending || !note.trim()} onClick={() => run(() => addCustomerNote(c.id, note), "Nota agregada", () => setNote(""))}>{tr("Guardar")}</Button>
            </div>
            {c.delivery_instructions && <p className="text-xs"><span className="text-(--ink-muted)">{tr("Instrucciones de entrega:")}</span> {c.delivery_instructions}</p>}
          </section>
        </div>

        {/* Saldo del cliente */}
        <aside className="h-fit space-y-2 rounded-2xl border border-(--border-card) bg-(--surface-subtle) p-4 text-xs">
          <p className="text-sm font-semibold text-(--ink)">{tr("Saldo del cliente")}</p>
          <div className="space-y-1 text-(--ink-muted)">
            {["Corriente", "1 – 30", "31 – 60", "61 – 90", tr("Más de 90")].map((k) => <Row key={k} k={k} v="—" />)}
            <p className="text-[11px]">{tr("La antigüedad de saldos llega con la facturación.")}</p>
          </div>
          <div className="space-y-1 border-t border-(--border-card) pt-2">
            {balances.length ? (
              balances.map((b) => (
                <div key={b.currency_code} className="space-y-1">
                  <Row k={`Pedidos abiertos (${b.open_orders})`} v={money(b.open_orders_total, b.currency_code)} />
                  <Row k={tr("Anticipos del cliente")} v={money(b.deposits, b.currency_code)} />
                  <Row k={tr("Saldo de pedidos")} v={money(b.open_balance, b.currency_code)} strong />
                </div>
              ))
            ) : (
              <Row k="Pedidos abiertos" v="—" />
            )}
          </div>
          {canSeeCredit && (
            <div className="space-y-1 border-t border-(--border-card) pt-2">
              <Row k={tr("Límite de crédito")} v={c.credit_limit ? money(c.credit_limit, c.credit_currency ?? "MXN") : tr("Sin crédito")} />
              <Row k={tr("Días de crédito")} v={String(c.credit_days)} />
              <Row k={tr("Crédito disponible")} v="—" />
              {c.credit_lock_exempt && <p className="text-(--ink-muted)">{tr("Exento del candado de crédito.")}</p>}
              {c.collection_notes && <p><span className="text-(--ink-muted)">{tr("Cobranza:")}</span> {c.collection_notes}</p>}
            </div>
          )}
        </aside>
      </div>

      {/* Pestañas como SPS */}
      <section className="space-y-3">
        <div className="flex flex-wrap gap-1 border-b border-(--border-card)" role="tablist">
          {tabs.map(([k, label, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("-mb-px rounded-t-lg border border-b-0 px-3 py-1.5 text-sm", tab === k ? "border-(--border-card) bg-white font-medium text-(--ink)" : "border-transparent text-(--ink-muted) hover:text-(--ink)")}>
              {label}{n ? ` (${n})` : ""}
            </button>
          ))}
          {["Cuentas por cobrar", "Recibos", "Remisiones", "Facturas", "Archivos"].map((l) => <span key={l} className="px-3 py-1.5 text-sm text-(--ink-muted)/60" title={tr("Próximamente")}>{l}</span>)}
        </div>

        {tab === "contactos" && <ContactsTab accountId={c.id} contacts={contacts} canAdd={canAddContact} canEdit={canEdit} canArchive={canArchive} pending={pending} run={run} />}
        {tab === "precios" && (
          <Grid head={["SKU", "Producto", "Precio", "Unidad", "Vigencia"]} empty="Sin precios especiales." rows={special.map((s) => [
            <span key="a" className="font-mono">{s.products?.sku ?? ""}</span>, s.products?.name ?? "", money(s.price, s.currency_code), s.unit_code, `${fmtDate(s.valid_from)}${s.valid_to ? ` – ${fmtDate(s.valid_to)}` : ""}`,
          ])} footer={<Link href="/erp/lists/productos/precios-cliente" className="text-xs underline">{tr("Administrar precios por cliente")}</Link>} />
        )}
        {tab === "asignado" && (
          <Grid head={[tr("Pedido"), "Serie", "Producto", "Medidas · cantidad", "Rack"]} empty="Sin placas asignadas." rows={allocated.map((a) => [
            <Link key="a" href={`/erp/sales/pedidos/${a.order_id}`} className="font-mono underline">{a.folio}</Link>, <span key="b" className="font-mono">{a.serial}</span>, a.product_name, `${formatDims(a.length_cm, a.width_cm)} = ${formatQty(a.qty_on_hand, a.unit_code)}`, a.location_code ?? "",
          ])} />
        )}
        {tab === "oportunidades" && (
          <Grid head={["Deal", "Nombre", "Etapa", "Valor s/IVA", "Vendedor", "Actualizado"]} empty="Sin oportunidades." rows={deals.map((d) => [
            <Link key="a" href={`/crm/deals?deal=${d.id}`} className="font-mono underline">{d.code}</Link>, d.name, STAGE[d.stage] ?? d.stage,
            d.value_mxn ? money(d.value_mxn, "MXN") : d.value_usd ? money(d.value_usd, "USD") : "—", name(d.owner_id), fmtDate(d.updated_at),
          ])} />
        )}
        {tab === "cotizaciones" && (
          <Grid head={["Folio", "Deal", "Total", "Estado", "Fecha"]} empty={tr("Sin cotizaciones. Se crean desde el deal.")} rows={quotes.map((q) => [
            <Link key="a" href={`/erp/sales/cotizaciones/${q.id}`} className="font-mono underline">{q.folio}</Link>, q.deals?.name ?? "—", money(q.total, q.currency_code),
            <Badge key="b" tone={QUOTE_STATUS_TONE[q.status]}>{tl(QUOTE_STATUS_LABEL[q.status])}</Badge>, fmtDate(q.created_at),
          ])} />
        )}
        {tab === "pedidos" && (
          <Grid head={[tr("Pedido"), "Obra", "Tipo", "Total", "Saldo", "Estado", "Fecha"]} empty="Sin pedidos abiertos." rows={openOrders.map((o) => [
            <Link key="a" href={`/erp/sales/pedidos/${o.id}`} className="font-mono underline">{o.folio}</Link>, o.project_name ?? "—", tl(FULFILLMENT_LABEL[o.fulfillment_type]), money(o.total, o.currency_code), money(orderBalance(o), o.currency_code),
            <Badge key="b" tone={ORDER_STATUS_TONE[o.status]}>{tl(ORDER_STATUS_LABEL[o.status])}</Badge>, fmtDate(o.created_at),
          ])} footer={orders.length > openOrders.length ? <span className="text-xs text-(--ink-muted)">{orders.length - openOrders.length} pedidos cerrados o cancelados.</span> : undefined} />
        )}
      </section>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dd className="font-semibold text-(--ink)">{value}</dd>
      <dt className="text-[11px] uppercase tracking-wide text-(--ink-muted)">{label}</dt>
    </div>
  );
}
function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      <p className="mb-1 rounded-md bg-(--surface-subtle) px-2 py-1 text-[11px] font-semibold text-(--ink)">{title}</p>
      <div className="px-2 text-(--ink)">{children}</div>
    </div>
  );
}
function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-2", strong && "font-semibold text-(--ink)")}>
      <span className="text-(--ink-muted)">{k}</span>
      <span className="text-right tabular-nums">{v}</span>
    </div>
  );
}
function Grid({ head, rows, empty, footer }: { head: string[]; rows: React.ReactNode[][]; empty: string; footer?: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-2xl border border-(--border-card)">
        <table className="w-full min-w-[640px] text-xs">
          <thead className="bg-(--surface-subtle) text-(--ink-muted)">
            <tr>{head.map((h) => <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {rows.map((r, i) => <tr key={i}>{r.map((cell, j) => <td key={j} className="px-3 py-2">{cell}</td>)}</tr>)}
            {!rows.length && <tr><td colSpan={head.length} className="px-3 py-6 text-center text-(--ink-muted)">{empty}</td></tr>}
          </tbody>
        </table>
      </div>
      {footer}
    </div>
  );
}

function ContactsTab({ accountId, contacts, canAdd, canEdit, canArchive, pending, run }: { accountId: string; contacts: Contact[]; canAdd: boolean; canEdit: boolean; canArchive: boolean; pending: boolean; run: (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string, after?: () => void) => void }) {
  const tr = useTr(ERP_LISTS);
  const empty = { first_name: "", last_name: "", job_title: "", email: "", phone_e164: "" };
  const [v, setV] = useState(empty);
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value })) });
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <Grid head={["Nombre", "Puesto", tr("Teléfono"), "Correo", ""]} empty="Sin contactos." rows={contacts.map((x) => [
        <span key="a" className="font-medium">{[x.first_name, x.last_name].filter(Boolean).join(" ")}</span>, x.job_title ?? "", x.phone_e164 ?? x.whatsapp_e164 ?? "", x.email ?? "", <span key="b" className="flex items-center justify-end gap-2">{x.is_primary && <Badge>{tr("Principal")}</Badge>}{canEdit && <ContactEditButton contactId={x.id} canArchive={canArchive} />}</span>,
      ])} />
      {canAdd && (
        <form
          className="space-y-2 rounded-2xl border border-(--border-card) p-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => addContact(accountId, v), "Contacto agregado", () => setV(empty));
          }}
        >
          <p className="text-sm font-semibold text-(--ink)">{tr("Agregar contacto")}</p>
          <Field label={tr("Nombre *")} htmlFor="ct-fn"><Input id="ct-fn" required maxLength={100} {...f("first_name")} /></Field>
          <Field label={tr("Apellidos")} htmlFor="ct-ln"><Input id="ct-ln" maxLength={100} {...f("last_name")} /></Field>
          <Field label={tr("Puesto")} htmlFor="ct-jt"><Input id="ct-jt" maxLength={100} {...f("job_title")} /></Field>
          <Field label={tr("Teléfono / WhatsApp")} htmlFor="ct-ph"><Input id="ct-ph" inputMode="tel" {...f("phone_e164")} /></Field>
          <Field label={tr("Correo")} htmlFor="ct-em"><Input id="ct-em" type="email" {...f("email")} /></Field>
          <DuplicateHint phone={v.phone_e164} email={v.email} />
          <Button type="submit" size="sm" disabled={pending || !v.first_name.trim()}>{tr("Agregar")}</Button>
        </form>
      )}
    </div>
  );
}
