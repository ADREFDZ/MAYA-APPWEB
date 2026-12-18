"use client";

import { DuplicateHint } from "@/components/crm/duplicate-hint";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import {
  Avatar,
  Badge,
  Button,
  ButtonLink,
  DocColumn,
  DocColumns,
  DocField,
  DocSub,
  Drawer,
  EmptyLine,
  Field,
  Input,
  MenuItem,
  MoreMenu,
  Notice,
  NoticeStack,
  PageHeader,
  SegmentedControl,
  Timeline,
  Totals,
  cn,
  useConfirm,
  useToast,
  type TotalRow,
} from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { CreditSummary } from "@/components/erp/credit-ui";
import type { CreditStatus } from "@/lib/erp/credit";
import { scopeHref } from "@/lib/space-routes";
import { formatDims, formatQty, UNIT_SHORT } from "@/lib/erp/inventory";
import { QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, money, type QuoteRow } from "../../../sales/shared";
import { FULFILLMENT_LABEL, ORDER_STATUS_LABEL, ORDER_STATUS_TONE, PROJECT_TYPE_LABEL, SEGMENT_LABEL, orderBalance, type OrderRow } from "../../../sales/orders-shared";
import { addContact, addCustomerNote } from "../actions";
import { deleteAccount, setAccountActive } from "@/app/(workspace)/crm/account-actions";
import { ContactEditButton } from "@/components/crm/contact-edit";
import { DOC_DELIVERY_LABEL, PRICE_LEVELS, formatAddress, missingFiscal, pickAddress, type Address, type CustomerRow } from "../shared";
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

const dateFmt = dateFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "America/Mexico_City" });
const monthFmt = dateFormat({ month: "short", year: "numeric", timeZone: "America/Mexico_City" });
const noteFmt = dateFormat({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
const asDate = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d);
const fmtDate = (d: string) => dateFmt.format(asDate(d)).replace(".", "");
const STAGE: Record<string, string> = { cotizacion_solicitada: "Cot. solicitada", cotizacion_enviada: "Cot. enviada", en_negociacion: "En negociación", en_pausa: "En pausa", ganada: "Ganado", perdida: "Perdido" };
const STAGE_TONE: Record<string, "info" | "warning" | "ok" | "neutral" | "danger"> = { cotizacion_solicitada: "neutral", cotizacion_enviada: "info", en_negociacion: "warning", en_pausa: "neutral", ganada: "ok", perdida: "danger" };
/** Tarjeta del documento (mismo molde que el pedido y la ficha del producto). */
const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";
const LINK = "font-medium text-(--ink) hover:underline";

type Move = "oportunidades" | "cotizaciones" | "pedidos" | "asignado" | "precios";

/** Un renglón de «Movimiento del cliente»: qué es, cuánto y su estado. */
function MoveRow({ href, title, sub, right, badge }: { href?: string; title: React.ReactNode; sub?: React.ReactNode; right?: React.ReactNode; badge?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-table">{href ? <Link href={href} className={LINK}>{title}</Link> : <span className="font-medium text-(--ink)">{title}</span>}</p>
        {sub && <p className="mt-0.5 text-xs text-(--ink-muted)">{sub}</p>}
      </div>
      {right && <span className="shrink-0 text-table tabular-nums text-(--ink)">{right}</span>}
      {badge}
    </li>
  );
}

/**
 * Ficha del cliente con el molde de documento (ADR-105): un aviso a la vez; a la izquierda datos con direcciones,
 * contactos, el movimiento del cliente y notas internas; a la derecha, fijos, saldo, crédito (con permiso) y
 * documentos. Reemplaza la cabecera, los bloques y las pestañas copiadas de SPS.
 */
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
  taxes,
  parent,
  userId,
  accountsTopic,
  canEdit,
  canDelete,
  canArchive,
  canStatement = false,
  canAddContact,
  canSeeCredit,
  credit = null,
  tasks,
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
  /** Nombre de cada clave de IVA (IVA16 → «IVA 16%»). */
  taxes: Record<string, string>;
  parent: { id: string; name: string } | null;
  userId: string;
  accountsTopic: string;
  canEdit: boolean;
  canDelete: boolean;
  canArchive: boolean;
  /** Ve la cartera (ADR-130): botón «Estado de cuenta». */
  canStatement?: boolean;
  canAddContact: boolean;
  canSeeCredit: boolean;
  /** Estado de crédito y candado (ADR-132). */
  credit?: CreditStatus | null;
  /** Tarjeta «Pendientes» (ADR-119). */
  tasks?: React.ReactNode;
}) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();
  const [move, setMove] = useState<Move>("oportunidades");
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const [stale, setStale] = useState(false);
  const own = useRef(0);
  const name = (id: string | null) => (!id ? null : id === userId ? tr("Tú") : (people[id] ?? null));
  const display = c.trade_name || c.legal_name;
  const bill = pickAddress(addresses, "fiscal");
  const ship = pickAddress(addresses, "entrega");
  const openOrders = orders.filter((o) => ["por_confirmar", "confirmado"].includes(o.status));
  const lastOrder = balances.map((b) => b.last_order_at).filter(Boolean).sort().at(-1) ?? null;
  const editHref = scopeHref(`/erp/lists/clientes/${c.id}/editar`, pathname);
  const noFiscal = missingFiscal(c);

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

  const archive = async () => {
    const ok = await confirm(
      c.is_active
        ? { title: tr("¿Archivar a {name}?", { name: display }), body: tr("Deja de aparecer en los buscadores. Conserva todo su historial y se puede reactivar."), confirmLabel: tr("Archivar"), tone: "warning" }
        : { title: tr("¿Reactivar a {name}?", { name: display }), body: tr("Vuelve a aparecer en los buscadores."), confirmLabel: tr("Reactivar"), tone: "neutral" },
    );
    if (ok) run(() => setAccountActive(c.id, !c.is_active), c.is_active ? tr("Cliente archivado") : tr("Cliente reactivado"));
  };
  const remove = async () => {
    const ok = await confirm({ title: tr("¿Eliminar a {name}?", { name: display }), body: tr("Solo se puede si no tiene cotizaciones, pedidos ni movimientos. No se puede deshacer."), confirmLabel: tr("Eliminar cliente"), tone: "danger" });
    if (!ok) return;
    start(async () => {
      const r = await deleteAccount(c.id);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Cliente eliminado"));
      router.push(scopeHref("/erp/lists/clientes", pathname));
    });
  };

  const lead = [c.account_types?.name, c.trade_name && c.trade_name !== c.legal_name ? tr("Razón social: {name}", { name: c.legal_name }) : null, c.customer_since ? tr("cliente desde {date}", { date: monthFmt.format(asDate(c.customer_since)).replace(".", "") }) : null]
    .filter(Boolean)
    .join(" · ");

  const moves: { value: Move; label: string; count: number }[] = [
    { value: "oportunidades", label: tr("Oportunidades"), count: deals.length },
    { value: "cotizaciones", label: tr("Cotizaciones"), count: quotes.length },
    { value: "pedidos", label: tr("Pedidos abiertos"), count: openOrders.length },
    { value: "asignado", label: tr("Placas asignadas"), count: allocated.length },
    { value: "precios", label: tr("Precios especiales"), count: special.length },
  ];

  const balanceRows: TotalRow[] = balances.flatMap((b) => [
    { key: `o${b.currency_code}`, label: tr("Pedidos abiertos ({n})", { n: b.open_orders }), value: money(b.open_orders_total, b.currency_code) },
    { key: `d${b.currency_code}`, label: tr("Anticipos"), value: money(b.deposits, b.currency_code), kind: "ok" as const },
    { key: `s${b.currency_code}`, label: balances.length > 1 ? tr("Saldo de pedidos {cur}", { cur: b.currency_code }) : tr("Saldo de pedidos"), value: money(b.open_balance, b.currency_code), kind: "total" as const },
  ]);
  const single = balances.length === 1 ? balances[0] : null;
  const paidPct = single && single.open_orders_total > 0 ? ((single.open_orders_total - single.open_balance) / single.open_orders_total) * 100 : null;

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/erp/lists/clientes", label: pathname.startsWith("/crm") ? tr("Cuentas") : tr("Clientes") }}
        title={<>{display}{c.customer_number != null && <span className="ml-2 align-baseline text-base font-normal tabular-nums text-(--ink-muted)">{c.customer_number}</span>}</>}
        status={
          !c.is_active || c.is_specifier || c.is_supplier || !c.is_customer ? (
            <span className="flex flex-wrap gap-1">
              {!c.is_active && <Badge tone="neutral">{tr("Archivado")}</Badge>}
              {c.is_specifier && <Badge tone="info">{tr("Especificador")}</Badge>}
              {c.is_supplier && <Badge tone="neutral">{tr("Proveedor")}</Badge>}
              {!c.is_customer && c.is_active && <Badge tone="neutral">{tr("No es cliente")}</Badge>}
            </span>
          ) : undefined
        }
        lead={lead || undefined}
        actions={
          <>
            {(canArchive || canDelete) && (
              <MoreMenu label={tr("Más acciones del cliente")}>
                {(close) => (
                  <>
                    <MenuItem onClick={() => { close(); router.push("/erp/lists/productos/precios-cliente"); }}>{tr("Precios por cliente")}</MenuItem>
                    {canArchive && <MenuItem onClick={() => { close(); void archive(); }}>{c.is_active ? tr("Archivar") : tr("Reactivar")}</MenuItem>}
                    {canDelete && <MenuItem onClick={() => { close(); void remove(); }}>{tr("Eliminar cliente")}</MenuItem>}
                  </>
                )}
              </MoreMenu>
            )}
            {canStatement && c.is_customer && <ButtonLink variant="secondary" href={`/erp/lists/clientes/${c.id}/estado-de-cuenta`}>{tr("Estado de cuenta")}</ButtonLink>}
            {canEdit && <ButtonLink href={editHref}>{tr("Editar")}</ButtonLink>}
          </>
        }
      />

      <NoticeStack max={1}>
        {c.sales_lock_note && <Notice tone="danger" title={tr("Ventas bloqueadas")}>{c.sales_lock_note}</Notice>}
        {c.credit_blocked && <Notice tone="danger" title={tr("Crédito retenido")}>{tr("Revisa con Crédito y cobranza antes de venderle a crédito.")}</Notice>}
        {stale && <Notice tone="info" title={tr("Otra persona actualizó este cliente")} onDismiss={() => setStale(false)}>{tr("Ya ves la versión más reciente.")}</Notice>}
        {c.sales_alert_note && <Notice tone="warning" title={tr("Nota para ventas")}>{c.sales_alert_note}</Notice>}
        {noFiscal && (
          <Notice tone="warning" title={tr("Faltan datos para facturar")} action={canEdit ? <ButtonLink href={`${editHref}#facturacion`} variant="secondary" size="sm">{tr("Completar datos fiscales")}</ButtonLink> : undefined}>
            {tr("Sin RFC, régimen fiscal y código postal fiscal no se puede timbrar la factura de sus pedidos.")}
          </Notice>
        )}
        {!c.is_active && <Notice tone="info" title={tr("Cliente archivado")}>{tr("No aparece en los buscadores; su historial se conserva.")}</Notice>}
      </NoticeStack>

      <DocColumns>
        <DocColumn>
          {/* Datos del cliente */}
          <section className={cn(CARD, "p-5 max-lg:order-1")}>
            <h2 className="mb-4 text-base font-medium text-(--ink)">{tr("Datos del cliente")}</h2>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 @container sm:grid-cols-3">
              <DocField label={tr("Vendedor")}>
                {name(c.owner_id) ?? <span className="font-normal text-(--ink-muted)">{tr("Sin vendedor")}</span>}
                <DocSub>{[name(c.secondary_owner_id) && tr("Apoyo: {name}", { name: name(c.secondary_owner_id)! }), name(c.project_manager_id) && tr("PM: {name}", { name: name(c.project_manager_id)! })].filter(Boolean).join(" · ")}</DocSub>
              </DocField>
              <DocField label={tr("Condiciones de pago")}>
                {c.payment_terms_code ? (terms[c.payment_terms_code] ?? c.payment_terms_code) : <span className="font-normal text-(--ink-muted)">—</span>}
                <DocSub>{[c.preferred_currency, c.tax_exempt ? tr("Exento de IVA") : (taxes[c.tax_code ?? "IVA16"] ?? c.tax_code ?? "IVA16")].join(" · ")}</DocSub>
              </DocField>
              <DocField label={tr("Nivel de precio")}>
                {PRICE_LEVELS[c.price_level] ?? c.price_level}
                <DocSub>{special.length ? (special.length === 1 ? tr("1 precio especial") : tr("{n} precios especiales", { n: special.length })) : null}</DocSub>
              </DocField>
              <DocField label={tr("Datos fiscales")}>
                {c.rfc ?? <span className="font-normal text-(--ink-muted)">{tr("Sin RFC")}</span>}
                <DocSub>{[c.kind === "persona" ? tr("Persona física") : c.kind === "empresa" ? tr("Persona moral") : null, c.tax_regime && tr("Régimen {code}", { code: c.tax_regime }), c.cfdi_use, c.fiscal_postal_code && tr("CP {cp}", { cp: c.fiscal_postal_code })].filter(Boolean).join(" · ")}</DocSub>
              </DocField>
              <DocField label={tr("Segmento")}>
                {c.end_use_segment ? tl(SEGMENT_LABEL[c.end_use_segment]) : <span className="font-normal text-(--ink-muted)">—</span>}
                <DocSub>{[tl(PROJECT_TYPE_LABEL[c.default_project_type]), tl(FULFILLMENT_LABEL[c.default_fulfillment])].filter(Boolean).join(" · ")}</DocSub>
              </DocField>
              <DocField label={tr("Ubicación")}>
                {c.branches?.code ?? <span className="font-normal text-(--ink-muted)">—</span>}
                <DocSub>{[c.referred_by && tr("Referido por {name}", { name: c.referred_by }), parent && tr("Cliente padre: {name}", { name: parent.name })].filter(Boolean).join(" · ")}</DocSub>
              </DocField>
            </dl>
            <dl className="mt-5 grid gap-x-6 gap-y-4 border-t border-(--border-card) pt-5 sm:grid-cols-2">
              <AddressField label={tr("Facturar a")} lines={formatAddress(bill)} empty={tr("Sin dirección fiscal")} />
              <AddressField label={tr("Enviar a")} lines={ship ? formatAddress(ship) : []} empty={bill ? tr("Igual que facturación") : tr("Sin dirección de envío")} />
            </dl>
            {(c.phone_e164 || c.mobile || c.email || c.delivery_instructions) && (
              <dl className="mt-5 grid gap-x-6 gap-y-4 border-t border-(--border-card) pt-5 sm:grid-cols-2">
                {(c.phone_e164 || c.mobile || c.email) && (
                  <DocField label={tr("Teléfono y correo")}>
                    <span className="font-normal">{[c.phone_e164, c.mobile].filter(Boolean).join(" · ") || "—"}</span>
                    <DocSub>{c.email}</DocSub>
                  </DocField>
                )}
                {c.delivery_instructions && <DocField label={tr("Instrucciones de entrega")}><span className="font-normal">{c.delivery_instructions}</span></DocField>}
              </dl>
            )}
          </section>

          {tasks}

          {/* Contactos */}
          <section className={cn(CARD, "max-lg:order-3")}>
            <div className="flex items-center justify-between gap-3 px-5 pb-1 pt-4">
              <h2 className="text-base font-medium text-(--ink)">{tr("Contactos")} <span className="ml-1 text-table font-normal text-(--ink-muted)">{contacts.length || ""}</span></h2>
              {canAddContact && <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>{tr("Agregar contacto")}</Button>}
            </div>
            {contacts.length ? (
              <ul className="divide-y divide-(--border-card)">
                {contacts.map((x) => {
                  const full = [x.first_name, x.last_name].filter(Boolean).join(" ");
                  return (
                    <li key={x.id} className="flex items-center gap-3 px-5 py-3">
                      <Avatar name={full} size={36} />
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 text-table font-medium text-(--ink)">{full}{x.is_primary && <Badge>{tr("Principal")}</Badge>}</p>
                        <p className="mt-0.5 text-xs text-(--ink-muted)">{[x.job_title, x.phone_e164 ?? x.whatsapp_e164, x.email].filter(Boolean).join(" · ") || tr("Sin teléfono ni correo")}</p>
                      </div>
                      {canEdit && <ContactEditButton contactId={x.id} canArchive={canArchive} />}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="px-5 pb-5 pt-2"><EmptyLine>{tr("Sin contactos todavía.")}</EmptyLine></div>
            )}
          </section>

          {/* Movimiento del cliente */}
          <section className={cn(CARD, "max-lg:order-4")}>
            <div className="space-y-3 px-5 pt-4">
              <h2 className="text-base font-medium text-(--ink)">{tr("Movimiento del cliente")}</h2>
              <div className="overflow-x-auto pb-1">
                <SegmentedControl<Move> label={tr("Movimiento del cliente")} size="sm" value={move} onChange={setMove} options={moves.map((m) => ({ value: m.value, label: m.label, count: m.count }))} />
              </div>
            </div>
            <ul className="divide-y divide-(--border-card) pb-2">
              {move === "oportunidades" && deals.map((d) => (
                <MoveRow key={d.id} href={`/crm/deals?deal=${d.id}`} title={<>{d.name} · <span className="font-mono text-xs">{d.code}</span></>}
                  sub={[d.value_mxn ? money(d.value_mxn, "MXN") : d.value_usd ? money(d.value_usd, "USD") : null, name(d.owner_id), tr("actualizado {date}", { date: fmtDate(d.updated_at) })].filter(Boolean).join(" · ")}
                  badge={<Badge tone={STAGE_TONE[d.stage] ?? "neutral"}>{tl(STAGE[d.stage] ?? d.stage)}</Badge>} />
              ))}
              {move === "cotizaciones" && quotes.map((q) => (
                <MoveRow key={q.id} href={`/erp/sales/cotizaciones/${q.id}`} title={<>{tr("Cotización {folio}", { folio: q.folio })}{q.deals?.name ? ` · ${q.deals.name}` : ""}</>}
                  sub={fmtDate(q.created_at)} right={money(q.total, q.currency_code)} badge={<Badge tone={QUOTE_STATUS_TONE[q.status]}>{tl(QUOTE_STATUS_LABEL[q.status])}</Badge>} />
              ))}
              {move === "pedidos" && openOrders.map((o) => (
                <MoveRow key={o.id} href={`/erp/sales/pedidos/${o.id}`} title={<>{tr("Pedido {folio}", { folio: o.folio })}{o.project_name ? ` · ${o.project_name}` : ""}</>}
                  sub={[tl(FULFILLMENT_LABEL[o.fulfillment_type]), tr("saldo {amount}", { amount: money(orderBalance(o), o.currency_code) }), fmtDate(o.created_at)].join(" · ")}
                  right={money(o.total, o.currency_code)} badge={<Badge tone={ORDER_STATUS_TONE[o.status]}>{tl(ORDER_STATUS_LABEL[o.status])}</Badge>} />
              ))}
              {move === "asignado" && allocated.map((a) => (
                <MoveRow key={a.id} href={`/erp/sales/pedidos/${a.order_id}`} title={<><span className="font-mono">{a.serial}</span> · {a.product_name}</>}
                  sub={[tr("Pedido {folio}", { folio: a.folio }), formatDims(a.length_cm, a.width_cm), a.location_code].filter(Boolean).join(" · ")} right={formatQty(a.qty_on_hand, a.unit_code)} />
              ))}
              {move === "precios" && special.map((s) => (
                <MoveRow key={s.id} title={<>{s.products?.name ?? "—"} · <span className="font-mono text-xs">{s.products?.sku}</span></>}
                  sub={`${fmtDate(s.valid_from)} – ${s.valid_to ? fmtDate(s.valid_to) : tr("sin fin")}`}
                  right={<>{money(s.price, s.currency_code)} <span className="text-xs text-(--ink-muted)">/ {UNIT_SHORT[s.unit_code] ?? s.unit_code}</span></>} />
              ))}
            </ul>
            {!moves.find((m) => m.value === move)?.count && (
              <div className="px-5 pb-5">
                <EmptyLine>
                  {move === "oportunidades" ? tr("Sin oportunidades.") : move === "cotizaciones" ? tr("Sin cotizaciones. Se crean desde el deal.") : move === "pedidos" ? tr("Sin pedidos abiertos.") : move === "asignado" ? tr("Sin placas asignadas.") : tr("Sin precios especiales.")}
                </EmptyLine>
              </div>
            )}
            {move === "pedidos" && orders.length > openOrders.length && <p className="px-5 pb-4 text-xs text-(--ink-muted)">{tr("{n} pedidos cerrados o cancelados.", { n: orders.length - openOrders.length })}</p>}
          </section>

          {/* Notas internas */}
          <section className={cn(CARD, "px-5 pb-5 pt-4 max-lg:order-5")}>
            <h2 className="mb-2 text-base font-medium text-(--ink)">{tr("Notas internas")}</h2>
            <Timeline
              items={[...notes].reverse().map((n) => ({ key: n.id, icon: "document" as const, title: n.body, sub: name(n.created_by) ?? undefined, when: noteFmt.format(new Date(n.created_at)).replace(".", "") }))}
              moreLabel={tr("Ver todas")}
              lessLabel={tr("Ver menos")}
            />
            <form
              className="mt-3 flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (note.trim()) run(() => addCustomerNote(c.id, note), tr("Nota agregada"), () => setNote(""));
              }}
            >
              <Input aria-label={tr("Agregar nota interna")} placeholder={tr("Agregar nota interna…")} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className="h-10" />
              <Button type="submit" variant="secondary" disabled={pending || !note.trim()}>{tr("Guardar")}</Button>
            </form>
          </section>
        </DocColumn>

        <DocColumn sticky>
          <section className={cn(CARD, "px-5 pb-5 pt-4 max-lg:order-2")}>
            <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Saldo")}</h2>
            {balanceRows.length ? (
              <Totals rows={balanceRows} meter={paidPct !== null ? { pct: paidPct, label: tr("Lo cobrado de sus pedidos abiertos"), hint: canStatement ? tr("La antigüedad de sus facturas está en el estado de cuenta.") : undefined } : undefined} />
            ) : (
              <p className="text-table text-(--ink-muted)">{tr("Sin pedidos abiertos.")}</p>
            )}
            {paidPct === null && canStatement && <p className="mt-3 text-xs text-(--ink-muted)">{tr("La antigüedad de sus facturas está en el estado de cuenta.")}</p>}
          </section>

          {canSeeCredit && (
            <section className={cn(CARD, "px-5 pb-5 pt-4 max-lg:order-6")}>
              <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Crédito")}</h2>
              {credit ? (
                <CreditSummary c={credit} collectionNotes={c.collection_notes} />
              ) : (
                <>
                  <Totals rows={[
                    { key: "l", label: tr("Límite"), value: c.credit_limit ? money(c.credit_limit, c.credit_currency ?? "MXN") : tr("Sin crédito") },
                    { key: "d", label: tr("Días de crédito"), value: String(c.credit_days) },
                    { key: "g", label: tr("Días de gracia"), value: String(c.hold_days) },
                  ]} />
                  {(c.credit_lock_exempt || c.collection_notes) && (
                    <div className="mt-3 space-y-1 text-xs text-(--ink-muted)">
                      {c.credit_lock_exempt && <p>{tr("Exento del candado de crédito.")}</p>}
                      {c.collection_notes && <p><span className="font-medium text-(--ink)">{tr("Cobranza:")}</span> {c.collection_notes}</p>}
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          <section className={cn(CARD, "px-5 pb-5 pt-4 max-lg:order-7")}>
            <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Documentos")}</h2>
            <Totals rows={[
              { key: "oc", label: tr("OC obligatoria"), value: c.po_required ? tr("Sí") : tr("No") },
              { key: "doc", label: tr("Enviar documentos por"), value: c.doc_delivery ? tl(DOC_DELIVERY_LABEL[c.doc_delivery]) : "—" },
              { key: "mor", label: tr("Cargos moratorios"), value: c.finance_charges ? tr("Sí") : tr("No") },
              { key: "last", label: tr("Último pedido"), value: lastOrder ? fmtDate(lastOrder) : tr("Sin pedidos") },
            ]} />
          </section>
        </DocColumn>
      </DocColumns>

      <Drawer open={adding} onClose={() => setAdding(false)} label={tr("Agregar contacto")} title={tr("Agregar contacto")} width="max-w-md">
        <ContactForm accountId={c.id} pending={pending} run={run} onDone={() => setAdding(false)} />
      </Drawer>
    </div>
  );
}

function AddressField({ label, lines, empty }: { label: string; lines: string[]; empty: string }) {
  return (
    <DocField label={label}>
      {lines.length ? (
        <>
          <span className="font-normal">{lines[0]}</span>
          <DocSub>{lines.slice(1).join(" · ")}</DocSub>
        </>
      ) : (
        <span className="font-normal text-(--ink-muted)">{empty}</span>
      )}
    </DocField>
  );
}

function ContactForm({ accountId, pending, run, onDone }: { accountId: string; pending: boolean; run: (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string, after?: () => void) => void; onDone: () => void }) {
  const tr = useTr(ERP_LISTS);
  const empty = { first_name: "", last_name: "", job_title: "", email: "", phone_e164: "" };
  const [v, setV] = useState(empty);
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value })) });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => addContact(accountId, v), tr("Contacto agregado"), () => { setV(empty); onDone(); });
      }}
    >
      <Field label={tr("Nombre *")} htmlFor="ct-fn"><Input id="ct-fn" required maxLength={100} {...f("first_name")} /></Field>
      <Field label={tr("Apellidos")} htmlFor="ct-ln"><Input id="ct-ln" maxLength={100} {...f("last_name")} /></Field>
      <Field label={tr("Puesto")} htmlFor="ct-jt"><Input id="ct-jt" maxLength={100} {...f("job_title")} /></Field>
      <Field label={tr("Teléfono / WhatsApp")} htmlFor="ct-ph"><Input id="ct-ph" inputMode="tel" {...f("phone_e164")} /></Field>
      <Field label={tr("Correo")} htmlFor="ct-em"><Input id="ct-em" type="email" {...f("email")} /></Field>
      <DuplicateHint phone={v.phone_e164} email={v.email} />
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={onDone}>{tr("Cancelar")}</Button>
        <Button type="submit" disabled={pending || !v.first_name.trim()}>{tr("Agregar contacto")}</Button>
      </div>
    </form>
  );
}
