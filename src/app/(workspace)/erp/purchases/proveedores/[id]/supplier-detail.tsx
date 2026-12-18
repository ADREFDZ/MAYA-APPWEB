"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  Badge,
  Button,
  ButtonLink,
  DocColumn,
  DocColumns,
  DocField,
  DocSub,
  EmptyLine,
  MenuItem,
  MoreMenu,
  Notice,
  NoticeStack,
  PageHeader,
  SegmentedControl,
  Totals,
  cn,
  useConfirm,
  useToast,
  type TotalRow,
} from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { money } from "../../../sales/shared";
import { PO_STATUS_LABEL, PO_STATUS_TONE, TRANSIT_LABEL, fmtDate, today, type PoStatus, type SiplStatus, type SupplierRow, type TransitStatus } from "../../shared";
import { saveSupplier } from "../../actions";
import type { Payables } from "../../../accounting/pagos-proveedores/shared";
import { SupplierDrawer } from "../suppliers-view";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

export type SupplierPo = { id: string; folio: string; status: PoStatus; currency_code: string; created_at: string; issued_at: string | null; purchase_order_lines: { id: string }[]; supplier_invoices: { id: string }[] };
export type SupplierSipl = { id: string; folio: string; status: SiplStatus; transit_status: TransitStatus; eta: string | null; container_number: string | null; invoice_number: string | null; invoice_date: string | null; received_on: string | null; purchase_orders: { folio: string } | null };
export type SupplierBill = { id: string; folio: string; bill_kind: "flete" | "gasto"; invoice_number: string | null; invoice_date: string; due_date: string | null; total: number; currency_code: string; status: string };
export type SupplierPayment = { id: string; folio: string; paid_on: string; amount: number; currency_code: string; status: "registrado" | "cancelado"; reference: string | null };

/** Tarjeta del documento (mismo molde que el pedido y la ficha del cliente). */
const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";
const LINK = "font-medium text-(--ink) hover:underline";
const OPEN_PO: PoStatus[] = ["borrador", "por_autorizar", "emitida", "parcial"];
type Move = "ordenes" | "embarques" | "porpagar" | "pagos" | "gastos";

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
 * Ficha del proveedor con el molde de documento (ADR-106): un aviso a la vez (facturas vencidas, inactivo); a la
 * izquierda datos y «Compras con el proveedor» (órdenes, embarques, por pagar, pagos y facturas de gasto); a la
 * derecha, fijos, lo que se le debe y lo que viene en camino. Se pone al día sola con los cambios de Compras.
 */
export function SupplierDetail({ supplier: s, pos, sipls, bills, payments, payables, poTotals, canEdit, canPay, tasks }: { supplier: SupplierRow; pos: SupplierPo[]; sipls: SupplierSipl[]; bills: SupplierBill[]; payments: SupplierPayment[]; payables: Payables | null; /** Total de cada OC; null si la persona no ve costos. */ poTotals: Record<string, number> | null; canEdit: boolean; canPay: boolean; /** Tarjeta «Pendientes» (ADR-119). */ tasks?: React.ReactNode }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const name = s.trade_name || s.legal_name;
  const t = today();
  const goods = s.supplier_kind !== "servicios";
  const payHref = `/erp/accounting/pagos-proveedores/nuevo?proveedor=${s.id}`;

  const openPos = pos.filter((p) => OPEN_PO.includes(p.status));
  const pending_sipls = sipls.filter((x) => x.status === "capturada");
  const docs = payables?.docs ?? [];
  const advances = (payables?.advances ?? []).filter((a) => a.unapplied > 0);
  const overdue = docs.filter((d) => d.due && d.due < t && !d.held);
  const nextEta = pending_sipls.map((x) => x.eta).filter((e): e is string => !!e && e >= t).sort()[0] ?? null;
  const posNoShip = pos.filter((p) => ["emitida", "parcial"].includes(p.status) && !p.supplier_invoices.length).length;

  const moves: { value: Move; label: string; count: number }[] = [
    ...(goods || pos.length ? [{ value: "ordenes" as const, label: tr("Órdenes de compra"), count: openPos.length }] : []),
    ...(goods || sipls.length ? [{ value: "embarques" as const, label: tr("Embarques"), count: pending_sipls.length }] : []),
    ...(payables ? [{ value: "porpagar" as const, label: tr("Por pagar"), count: docs.length }] : []),
    ...(payables ? [{ value: "pagos" as const, label: tr("Pagos"), count: payments.filter((x) => x.status === "registrado").length }] : []),
    ...(!goods || bills.length ? [{ value: "gastos" as const, label: tr("Facturas de gasto"), count: bills.length }] : []),
  ];
  const [move, setMove] = useState<Move>(moves[0]?.value ?? "ordenes");
  const [allPos, setAllPos] = useState(false);
  const shownPos = allPos ? pos : openPos;

  // Por pagar por moneda: facturas abiertas, anticipos sin aplicar y lo neto.
  const currencies = [...new Set([...docs.map((d) => d.currency), ...advances.map((a) => a.currency ?? s.preferred_currency)])];
  const payRows: TotalRow[] = currencies.flatMap((cur) => {
    const ds = docs.filter((d) => d.currency === cur);
    const owed = ds.reduce((x, d) => x + Number(d.balance), 0);
    const adv = advances.filter((a) => (a.currency ?? s.preferred_currency) === cur).reduce((x, a) => x + Number(a.unapplied), 0);
    const suffix = currencies.length > 1 ? ` ${cur}` : "";
    return [
      { key: `d${cur}`, label: tr("Facturas abiertas ({n})", { n: ds.length }) + suffix, value: money(owed, cur) },
      ...(adv ? [{ key: `a${cur}`, label: tr("Anticipos sin aplicar") + suffix, value: money(adv, cur), kind: "ok" as const }] : []),
      { key: `s${cur}`, label: tr("Saldo") + suffix, value: money(owed - adv, cur), kind: "total" as const },
    ];
  });

  const toggleActive = async () => {
    const ok = await confirm(
      s.is_active
        ? { title: tr("¿Desactivar a {name}?", { name }), body: tr("Ya no aparece al hacer órdenes de compra ni pagos. Su historial se conserva y se puede reactivar."), confirmLabel: tr("Desactivar"), tone: "warning" }
        : { title: tr("¿Reactivar a {name}?", { name }), body: tr("Vuelve a aparecer en órdenes de compra y pagos."), confirmLabel: tr("Reactivar"), tone: "neutral" },
    );
    if (!ok) return;
    start(async () => {
      const r = await saveSupplier(s.id, {
        legal_name: s.legal_name, trade_name: s.trade_name ?? "", kind: s.kind, rfc: s.rfc ?? "", country: s.country, preferred_currency: s.preferred_currency,
        email: s.email ?? "", phone_e164: s.phone_e164 ?? "", website: s.website ?? "", supplier_kind: s.supplier_kind ?? "", supplier_terms_text: s.supplier_terms_text ?? "", supplier_terms_code: s.supplier_terms_code ?? "",
        lead_time_days: s.lead_time_days?.toString() ?? "", notes: s.notes ?? "", is_active: !s.is_active,
      });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(s.is_active ? tr("Proveedor desactivado") : tr("Proveedor reactivado"));
      router.refresh();
    });
  };

  const kindText = s.supplier_kind === "mercancia" ? tr("De inventario") : s.supplier_kind === "servicios" ? tr("De gastos") : tr("Sin tipo");
  const lead = [kindText, s.country, s.preferred_currency, s.is_customer ? tr("también es cliente") : null, tr("proveedor desde {year}", { year: new Date(s.created_at).getFullYear() })].filter(Boolean).join(" · ");

  return (
    <div className="space-y-5">
      <LiveRefresh topics={["erp:purchasing:all"]} />
      <PageHeader
        back={{ href: "/erp/purchases/proveedores", label: tr("Proveedores") }}
        title={<>{name}<span className="ml-2 align-baseline font-mono text-base font-normal text-(--ink-muted)">{s.code}</span></>}
        status={!s.is_active ? <Badge tone="neutral">{tr("Inactivo")}</Badge> : undefined}
        lead={lead}
        actions={
          <>
            <MoreMenu label={tr("Más acciones del proveedor")}>
              {(close) => (
                <>
                  {canPay && s.is_active && <MenuItem onClick={() => { close(); router.push(payHref); }}>{tr("Registrar pago")}</MenuItem>}
                  {payables && <MenuItem onClick={() => { close(); router.push("/erp/accounting/pagos-proveedores"); }}>{tr("Ver todos los pagos")}</MenuItem>}
                  {canEdit && <MenuItem disabled={pending} onClick={() => { close(); void toggleActive(); }}>{s.is_active ? tr("Desactivar") : tr("Reactivar")}</MenuItem>}
                </>
              )}
            </MoreMenu>
            {canEdit && <Button variant={goods && s.is_active ? "secondary" : "primary"} onClick={() => setEditing(true)}>{tr("Editar")}</Button>}
            {canEdit && goods && s.is_active && <ButtonLink href={`/erp/purchases/ordenes/nueva?proveedor=${s.id}`}><Icon name="plus" className="size-4" />{tr("Nueva orden de compra")}</ButtonLink>}
          </>
        }
      />

      <NoticeStack max={1}>
        {overdue.length > 0 && (
          <Notice tone="warning" title={overdue.length === 1 ? tr("1 factura vencida") : tr("{n} facturas vencidas", { n: overdue.length })} action={canPay ? <ButtonLink href={payHref} variant="secondary" size="sm">{tr("Registrar pago")}</ButtonLink> : undefined}>
            {overdue.slice(0, 2).map((d) => tr("{doc} venció el {date}: saldo {amount}", { doc: d.doc_type === "sipl" ? tr("SIPL {folio}", { folio: d.folio }) : tr("Factura {folio}", { folio: d.folio }), date: fmtDate(d.due), amount: money(d.balance, d.currency) })).join(" · ")}
          </Notice>
        )}
        {!s.is_active && <Notice tone="info" title={tr("Proveedor inactivo")}>{tr("No aparece al hacer órdenes de compra ni pagos; su historial se conserva.")}</Notice>}
      </NoticeStack>

      <DocColumns>
        <DocColumn>
          <section className={cn(CARD, "p-5 max-lg:order-1")}>
            <h2 className="mb-4 text-base font-medium text-(--ink)">{tr("Datos del proveedor")}</h2>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
              <DocField label={tr("Condiciones de pago")}>
                {s.supplier_terms_text ?? <span className="font-normal text-(--ink-muted)">—</span>}
                <DocSub>{s.supplier_terms_text ? tr("Se copian a cada OC") : null}</DocSub>
              </DocField>
              <DocField label={tr("Tiempo de entrega")}>
                {s.lead_time_days != null ? tr("{lead_time_days} días", { lead_time_days: s.lead_time_days }) : <span className="font-normal text-(--ink-muted)">—</span>}
              </DocField>
              <DocField label={tr("Moneda habitual")}>
                {s.preferred_currency}
                <DocSub>{s.kind === "persona" ? tr("Persona física") : tr("Empresa")}</DocSub>
              </DocField>
              <DocField label={tr("Contacto")}>
                {s.email ?? s.phone_e164 ?? <span className="font-normal text-(--ink-muted)">{tr("Sin correo ni teléfono")}</span>}
                <DocSub>{s.email ? s.phone_e164 : null}</DocSub>
              </DocField>
              <DocField label={tr("RFC")}>
                {s.rfc ?? <span className="font-normal text-(--ink-muted)">{s.country === "MX" ? tr("Sin RFC") : tr("Extranjero")}</span>}
                <DocSub>{s.country}</DocSub>
              </DocField>
              <DocField label={tr("Sitio web")}>
                {s.website ? <a href={/^https?:\/\//.test(s.website) ? s.website : `https://${s.website}`} target="_blank" rel="noopener noreferrer" className="hover:underline">{s.website.replace(/^https?:\/\//, "")}</a> : <span className="font-normal text-(--ink-muted)">—</span>}
              </DocField>
            </dl>
            {s.notes && (
              <dl className="mt-5 border-t border-(--border-card) pt-5">
                <DocField label={tr("Notas")}><span className="whitespace-pre-line font-normal">{s.notes}</span></DocField>
              </dl>
            )}
          </section>

          {tasks}

          {moves.length > 0 && (
            <section className={cn(CARD, "max-lg:order-3")}>
              <div className="space-y-3 px-5 pt-4">
                <h2 className="text-base font-medium text-(--ink)">{tr("Compras con el proveedor")}</h2>
                <div className="overflow-x-auto pb-1">
                  <SegmentedControl<Move> label={tr("Compras con el proveedor")} size="sm" value={move} onChange={setMove} options={moves.map((m) => ({ value: m.value, label: m.label, count: m.count }))} />
                </div>
              </div>
              <ul className="divide-y divide-(--border-card) pb-2">
                {move === "ordenes" && shownPos.map((p) => (
                  <MoveRow key={p.id} href={`/erp/purchases/ordenes/${p.id}`} title={tr("OC {folio}", { folio: p.folio })}
                    sub={[p.issued_at ? tr("Emitida {date}", { date: fmtDate(p.issued_at) }) : tr("Creada {date}", { date: fmtDate(p.created_at) }), p.purchase_order_lines.length === 1 ? tr("1 renglón") : tr("{n} renglones", { n: p.purchase_order_lines.length })].join(" · ")}
                    right={poTotals && poTotals[p.id] !== undefined ? money(poTotals[p.id], p.currency_code) : undefined} badge={<Badge tone={PO_STATUS_TONE[p.status]}>{tl(PO_STATUS_LABEL[p.status])}</Badge>} />
                ))}
                {move === "embarques" && pending_sipls.map((x) => (
                  <MoveRow key={x.id} href={`/erp/purchases/sipl/${x.id}`} title={<>{tr("SIPL {folio}", { folio: x.folio })}{x.container_number ? ` · ${x.container_number}` : ""}</>}
                    sub={[x.purchase_orders ? tr("OC {folio}", { folio: x.purchase_orders.folio }) : null, x.invoice_number ? tr("Factura {folio}", { folio: x.invoice_number }) : null, x.eta ? tr("llega {date}", { date: fmtDate(x.eta) }) : null].filter(Boolean).join(" · ")}
                    badge={<Badge tone="info">{tl(TRANSIT_LABEL[x.transit_status])}</Badge>} />
                ))}
                {move === "porpagar" && docs.map((d) => (
                  <MoveRow key={`${d.doc_type}${d.id}`} href={d.doc_type === "sipl" ? `/erp/purchases/sipl/${d.id}` : `/erp/purchases/gastos/${d.id}`}
                    title={<>{d.doc_type === "sipl" ? tr("SIPL {folio}", { folio: d.folio }) : tr("Factura {folio}", { folio: d.folio })}{d.number ? ` · ${d.number}` : ""}</>}
                    sub={[fmtDate(d.date), d.due ? tr("vence {date}", { date: fmtDate(d.due) }) : null, tr("de {total}", { total: money(d.total, d.currency) })].filter(Boolean).join(" · ")}
                    right={money(d.balance, d.currency)}
                    badge={d.held ? <Badge tone="neutral">{tr("Pago retenido")}</Badge> : d.due && d.due < t ? <Badge tone="warning">{tr("Vencida")}</Badge> : undefined} />
                ))}
                {move === "pagos" && payments.map((x) => (
                  <MoveRow key={x.id} href={`/erp/accounting/pagos-proveedores/${x.id}`} title={tr("Pago {folio}", { folio: x.folio })}
                    sub={[fmtDate(x.paid_on), x.reference].filter(Boolean).join(" · ")} right={money(x.amount, x.currency_code)}
                    badge={x.status === "cancelado" ? <Badge tone="danger">{tr("Cancelado")}</Badge> : undefined} />
                ))}
                {move === "gastos" && bills.map((b) => (
                  <MoveRow key={b.id} href={`/erp/purchases/gastos/${b.id}`} title={<>{tr("Factura {folio}", { folio: b.folio })}{b.invoice_number ? ` · ${b.invoice_number}` : ""}</>}
                    sub={[fmtDate(b.invoice_date), b.due_date ? tr("vence {date}", { date: fmtDate(b.due_date) }) : null, b.bill_kind === "flete" ? tr("Flete") : tr("Gasto")].filter(Boolean).join(" · ")}
                    right={money(b.total, b.currency_code)} />
                ))}
              </ul>
              {(move === "ordenes" ? shownPos.length : moves.find((m) => m.value === move)?.count ?? 0) === 0 && move !== "pagos" && (
                <div className="px-5 pb-5">
                  <EmptyLine>
                    {move === "ordenes" ? tr("Sin órdenes de compra abiertas.") : move === "embarques" ? tr("Sin embarques en camino.") : move === "porpagar" ? tr("No se le debe nada.") : tr("Sin facturas de gasto abiertas.")}
                  </EmptyLine>
                </div>
              )}
              {move === "pagos" && !payments.length && <div className="px-5 pb-5"><EmptyLine>{tr("Sin pagos registrados.")}</EmptyLine></div>}
              {move === "ordenes" && pos.length > openPos.length && (
                <p className="px-5 pb-4 text-xs">
                  <button type="button" onClick={() => setAllPos((v) => !v)} className="font-medium text-(--ink-muted) hover:text-(--ink)">
                    {allPos ? tr("Ver solo las abiertas") : tr("Ver también {n} cerradas o recibidas", { n: pos.length - openPos.length })}
                  </button>
                </p>
              )}
            </section>
          )}
        </DocColumn>

        <DocColumn sticky>
          {payables && (
            <section className={cn(CARD, "px-5 pb-5 pt-4 max-lg:order-2")}>
              <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Por pagar")}</h2>
              {payRows.length ? <Totals rows={payRows} /> : <p className="text-table text-(--ink-muted)">{tr("No se le debe nada.")}</p>}
              {canPay && s.is_active && <ButtonLink href={payHref} variant="secondary" size="sm" className="mt-4 w-full justify-center">{tr("Registrar pago")}</ButtonLink>}
            </section>
          )}
          {(goods || sipls.length > 0) && (
            <section className={cn(CARD, "px-5 pb-5 pt-4 max-lg:order-4")}>
              <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("En camino")}</h2>
              <Totals rows={[
                { key: "t", label: tr("Embarques sin recibir"), value: String(pending_sipls.length) },
                { key: "e", label: tr("Próxima llegada"), value: nextEta ? fmtDate(nextEta) : "—" },
                { key: "o", label: tr("OC sin embarque"), value: String(posNoShip) },
              ]} />
            </section>
          )}
        </DocColumn>
      </DocColumns>

      {editing && (
        <SupplierDrawer
          row={s}
          defaultKind={s.supplier_kind ?? "mercancia"}
          onClose={() => setEditing(false)}
          onSaved={() => {
            toast.ok(tr("Proveedor guardado"));
            setEditing(false);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
