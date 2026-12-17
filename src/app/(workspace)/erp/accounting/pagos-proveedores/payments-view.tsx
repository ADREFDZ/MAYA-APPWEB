"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  ButtonLink,
  DataTable,
  EmptyState,
  FilterSelect,
  PageHeader,
  PagerFooter,
  SearchInput,
  ViewTabs,
  cn,
  useListView,
  usePager,
  viewFromParams,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { money } from "../../sales/shared";
import { fmtDate, supplierName } from "../../purchases/shared";
import { METHOD_LABEL, PAYMENT_SELECT, appDocHref, appDocLabel, paymentTotals, type PaymentRow } from "./shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type Tab = "todos" | "anticipos" | "cancelados";
const FETCH_LIMIT = 2000;

/**
 * Pagos a proveedores (Payments de SPS) con el molde «Lista» (ADR-109): pestañas (registrados, anticipos por
 * aplicar, cancelados), buscador, filtros de proveedor, moneda y banco, 5 columnas (pago, proveedor con banco y
 * referencia, a qué se aplicó, monto con lo aplicado y lo que queda) y 50 por página con los anticipos por aplicar
 * por moneda al pie. Tiempo real fila por fila.
 */
export function PaymentsView({ initialRows, params, canCreate, loadError }: { initialRows: PaymentRow[]; params: Record<string, string | undefined>; canCreate: boolean; loadError?: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const [rows, setRows] = useState(initialRows);
  const [q, setQ] = useState("");
  const [supplier, setSupplier] = useState("");
  const [currency, setCurrency] = useState("");
  const [bank, setBank] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());

  const refetch = async (id: string) => {
    const { data } = await realtimeClient().from("supplier_payments").select(PAYMENT_SELECT).eq("id", id).maybeSingle();
    if (!data) return;
    const row = data as unknown as PaymentRow;
    setRows((list) => (list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [row, ...list]));
    setFlash((s) => new Set([...s, row.id]));
    window.setTimeout(() => setFlash((s) => { const n = new Set(s); n.delete(row.id); return n; }), 1600);
  };
  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    async ({ table, record }) => {
      if (table === "supplier_payments" && record?.id) return refetch(record.id as string);
      if (table === "supplier_payment_applications" && record?.id) {
        const { data } = await realtimeClient().from("supplier_payment_applications").select("payment_id").eq("id", record.id as string).maybeSingle();
        if (data) await refetch((data as { payment_id: string }).payment_id);
      }
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("supplier_payments").select(PAYMENT_SELECT).order("paid_on", { ascending: false }).order("folio", { ascending: false }).limit(FETCH_LIMIT);
        if (data) setRows(data as unknown as PaymentRow[]);
      },
    },
  );

  const views: ListView<Tab, PaymentRow>[] = [
    { value: "todos", label: tr("Registrados"), test: (r) => r.status === "registrado" },
    { value: "anticipos", label: tr("Anticipos por aplicar"), params: { filtro: "anticipos" }, test: (r) => paymentTotals(r).unapplied > 0 },
    { value: "cancelados", label: tr("Cancelados"), test: (r) => r.status === "cancelado" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (supplier && supplierName(r.accounts) !== supplier) return false;
      if (currency && r.currency_code !== currency) return false;
      if (bank && r.bank_accounts?.bank_name !== bank) return false;
      if (!s) return true;
      return [r.folio, r.reference, r.accounts?.legal_name, r.accounts?.trade_name, r.purchase_orders?.folio, r.supplier_invoices?.folio, ...r.supplier_payment_applications.map((a) => a.supplier_invoices?.folio ?? a.vendor_bills?.folio)].some((v) => v?.toLowerCase().includes(s));
    });
  }, [rows, q, inView, supplier, currency, bank]);
  const { top, shown, footer } = usePager(visible, `${q}|${supplier}|${currency}|${bank}|${view}`);

  // Anticipos por aplicar por moneda de lo que se ve (cuadra contra la cuenta de anticipos a proveedores cada mes).
  const pendingByCur = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of visible) {
      const u = paymentTotals(r).unapplied;
      if (u > 0) m.set(r.currency_code, (m.get(r.currency_code) ?? 0) + u);
    }
    return [...m.entries()];
  }, [visible]);

  const facet = (get: (r: PaymentRow) => string | null | undefined): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v && v !== "—") m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(q.trim() || supplier || currency || bank);
  const clearAll = () => { setQ(""); setSupplier(""); setCurrency(""); setBank(""); };

  const columns: DataColumn<PaymentRow>[] = [
    {
      key: "pago",
      header: tr("Pago"),
      card: "title",
      className: "w-32",
      cell: (r) => (
        <span className="block">
          <span className="block font-mono text-xs font-semibold text-(--ink)">{r.folio}</span>
          <span className="block text-xs text-(--ink-muted) max-md:hidden">{fmtDate(r.paid_on)}</span>
        </span>
      ),
    },
    {
      key: "proveedor",
      header: tr("Proveedor"),
      card: "sub",
      className: "min-w-52",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium">{supplierName(r.accounts)}</span>
          <span className="block truncate text-xs text-(--ink-muted)">
            {[r.bank_accounts?.bank_name, tl(METHOD_LABEL[r.method]), r.reference].filter(Boolean).join(" · ")}
            <span className="md:hidden"> · {fmtDate(r.paid_on)}</span>
          </span>
        </span>
      ),
    },
    {
      key: "aplicado",
      header: tr("Se aplicó a"),
      card: "meta",
      className: "min-w-44",
      cell: (r) => {
        const apps = r.supplier_payment_applications.filter((a) => a.status === "vigente");
        const link = r.po_id ? { href: `/erp/purchases/ordenes/${r.po_id}`, text: tr("OC {folio}", { folio: r.purchase_orders?.folio ?? "" }) } : r.sipl_id ? { href: `/erp/purchases/sipl/${r.sipl_id}`, text: tr("SIPL {folio}", { folio: r.supplier_invoices?.folio ?? "" }) } : null;
        if (!apps.length)
          return link ? (
            <span className="block text-table">
              <span className="text-(--ink-muted)">{tr("Anticipo de")} </span>
              <Link href={link.href} className="font-mono text-xs hover:underline">{link.text}</Link>
            </span>
          ) : (
            <span className="text-(--ink-muted) max-md:hidden">—</span>
          );
        return (
          <span className="block text-table">
            {apps.slice(0, 2).map((a, i) => (
              <span key={a.id}>
                {i > 0 && ", "}
                <Link href={appDocHref(a)} className="font-mono text-xs hover:underline">{appDocLabel(a)}</Link>
              </span>
            ))}
            {apps.length > 2 && <span className="text-xs text-(--ink-muted)"> {tr("y {n} más", { n: String(apps.length - 2) })}</span>}
            {link && <span className="block text-xs text-(--ink-muted)">{tr("Anticipo de")} {link.text}</span>}
          </span>
        );
      },
    },
    {
      key: "monto",
      header: tr("Monto"),
      align: "right",
      card: "amount",
      className: "whitespace-nowrap",
      cell: (r) => {
        const t = paymentTotals(r);
        return (
          <span className="block">
            {money(r.amount, r.currency_code)}
            
            {r.status === "registrado" && t.unapplied > 0 && t.applied > 0 && <span className="block text-xs font-normal text-(--ink-muted)">{tr("aplicado {amount}", { amount: money(t.applied, r.currency_code) })}</span>}
          </span>
        );
      },
    },
    {
      key: "estado",
      header: tr("Estado"),
      card: "status",
      cell: (r) => {
        if (r.status === "cancelado") return <Badge tone="danger">{tr("Cancelado")}</Badge>;
        const t = paymentTotals(r);
        return t.unapplied > 0 ? (
          <Badge tone="warning">{tr("Por aplicar {amount}", { amount: money(t.unapplied, r.currency_code) })}</Badge>
        ) : (
          <Badge tone="ok">{tr("Aplicado")}</Badge>
        );
      },
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Pagos a proveedores")}
        count={counts[view]}
        lead={tr("Lo que ya salió del banco. Lo que no se aplica a una factura queda como anticipo, ligado a su OC o SIPL.")}
        actions={canCreate ? <ButtonLink href="/erp/accounting/pagos-proveedores/nuevo"><Icon name="plus" className="size-4" />{tr("Nuevo pago")}</ButtonLink> : undefined}
      />
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Filtro de pagos")} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Folio, proveedor, referencia, OC o SIPL…")} aria-label={tr("Buscar pagos")} />
          </div>
          <FilterSelect label={tr("Proveedor")} value={supplier} options={facet((r) => supplierName(r.accounts))} onChange={setSupplier} />
          <FilterSelect label={tr("Moneda")} value={currency} options={facet((r) => r.currency_code)} onChange={setCurrency} />
          <FilterSelect label={tr("Banco")} value={bank} options={facet((r) => r.bank_accounts?.bank_name)} onChange={setBank} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        href={(r) => `/erp/accounting/pagos-proveedores/${r.id}`}
        rowClassName={(r) => cn(r.status === "cancelado" && "opacity-60", flash.has(r.id) && "maya-row-flash")}
        empty={
          loadError ? (
            <EmptyState title={tr("No se pudieron cargar los pagos.")} description={tr("Recarga la página; si sigue igual, avisa a Sistemas.")} />
          ) : rows.length ? (
            <EmptyState variant="search" compact title={view === "anticipos" && !anyFilter ? tr("No hay anticipos por aplicar.") : tr("Ningún pago coincide con la búsqueda.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay pagos a proveedores.")} description={canCreate ? tr("Registra el primero con «Nuevo pago» cuando salga del banco.") : undefined} />
          )
        }
        footer={
          <PagerFooter {...footer}>
            {pendingByCur.length > 0 && (
              <span className="tabular-nums">
                {tr("Anticipos por aplicar:")}
                {pendingByCur.map(([c, v]) => <span key={c} className="ml-2 font-medium text-(--ink)">{money(v, c)}</span>)}
              </span>
            )}
          </PagerFooter>
        }
      />
      {rows.length >= FETCH_LIMIT && <p className="text-xs text-(--ink-muted)">{tr("Se muestran los {n} pagos más recientes.", { n: String(FETCH_LIMIT) })}</p>}
    </div>
  );
}
