"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  Badge,
  ButtonLink,
  DataTable,
  EmptyState,
  FilterSelect,
  Input,
  Kpi,
  PageHeader,
  PagerFooter,
  SearchInput,
  SegmentedControl,
  ViewTabs,
  cn,
  useListView,
  usePager,
  viewFromParams,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { BUCKETS, BUCKET_LABEL, agingByCustomer, bucketOf, daysPastDue, dueDate, totalsByCurrency, type Bucket, type CustomerAging, type OpenItem } from "@/lib/erp/receivables";
import { CreditBadge } from "@/components/erp/credit-ui";
import { isLocked, type CreditStatus } from "@/lib/erp/credit";
import { money } from "../../sales/shared";
import { fmtDate } from "../../purchases/shared";

type Tab = "consaldo" | "vencidos" | "candado" | "anticipos";
type Mode = "clientes" | "documentos";

const BUCKET_TONE: Record<Bucket, string> = {
  por_vencer: "bg-(--maya-cool-gray-1)",
  d1_30: "bg-warning/60",
  d31_60: "bg-warning",
  d61_90: "bg-danger/70",
  d90: "bg-danger",
};

/** Barra de antigüedad del cliente: cada tramo con su ancho según su peso en el saldo. */
function AgingBar({ r }: { r: CustomerAging }) {
  const tl = useTrLoose(ERP_ACCOUNTING);
  if (!(r.balance > 0)) return null;
  return (
    <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-(--surface-subtle)" aria-hidden>
      {BUCKETS.map((b) => (r.buckets[b] > 0 ? <span key={b} title={tl(BUCKET_LABEL[b])} className={BUCKET_TONE[b]} style={{ width: `${(r.buckets[b] / r.balance) * 100}%` }} /> : null))}
    </span>
  );
}

/**
 * Cuentas por cobrar (ADR-130), como «Aged Receivables» de SPS pero con el molde «Lista»: por cliente (antigüedad
 * por días vencidos, anticipos por aplicar y uso del límite de crédito) o por documento (cada factura con saldo y
 * cada anticipo sin aplicar). Cada moneda va aparte. El corte se cambia con «Al día».
 */
export function ArView({ items, asOf, today, params, canStatement, canCollect, credit = {} }: { items: OpenItem[]; asOf: string; today: string; params: Record<string, string | undefined>; canStatement: boolean; canCollect?: boolean; credit?: Record<string, CreditStatus> }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(params.ver === "documentos" ? "documentos" : "clientes");
  const [q, setQ] = useState("");
  const [seller, setSeller] = useState("");
  const [currency, setCurrency] = useState("");
  const [bucket, setBucket] = useState("");

  const customers = useMemo(() => agingByCustomer(items, asOf), [items, asOf]);
  const views: ListView<Tab, CustomerAging>[] = [
    { value: "consaldo", label: tr("Con saldo"), test: (r) => r.balance > 0 },
    { value: "vencidos", label: tr("Vencidos"), params: { filtro: "vencidos" }, test: (r) => r.overdue > 0 },
    // Candado de hoy (ADR-132): retenido, vencido más allá de sus días de gracia o arriba de su límite.
    { value: "candado", label: tr("Con candado"), params: { filtro: "candado" }, test: (r) => isLocked(credit[r.account_id] ?? null) },
    { value: "anticipos", label: tr("Con anticipo por aplicar"), params: { filtro: "anticipos" }, test: (r) => r.deposits > 0 },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), customers);
  const keys = useMemo(() => new Set(customers.filter(inView).map((r) => r.key)), [customers, inView]);

  const match = (name: string, code: string | null, sellerName: string | null, cur: string) => {
    if (seller && (sellerName ?? "—") !== seller) return false;
    if (currency && cur !== currency) return false;
    const s = q.trim().toLowerCase();
    return !s || [name, code].some((v) => v?.toLowerCase().includes(s));
  };
  const shownCustomers = useMemo(
    () => customers.filter((r) => inView(r) && match(r.account_name, r.account_code, r.seller_name, r.currency) && (!bucket || r.buckets[bucket as Bucket] > 0)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [customers, inView, q, seller, currency, bucket],
  );
  const shownDocs = useMemo(
    () =>
      items
        .filter((i) => i.balance > 0.004 && keys.has(`${i.account_id}|${i.currency}`) && match(i.account_name, i.account_code, i.seller_name, i.currency))
        .filter((i) => !bucket || (i.kind === "factura" && bucketOf(i, asOf) === bucket))
        .filter((i) => view !== "anticipos" || i.kind === "anticipo")
        .filter((i) => view !== "vencidos" || (i.kind === "factura" && daysPastDue(i, asOf) > 0))
        .filter((i) => view !== "candado" || i.kind === "factura")
        .sort((a, b) => (a.kind === b.kind ? daysPastDue(b, asOf) - daysPastDue(a, asOf) : a.kind === "factura" ? -1 : 1)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, keys, q, seller, currency, bucket, view, asOf],
  );
  const pagerKey = `${mode}|${view}|${q}|${seller}|${currency}|${bucket}`;
  const custPager = usePager(shownCustomers, pagerKey);
  const docPager = usePager(shownDocs, pagerKey);
  const totals = totalsByCurrency(customers.filter((r) => (!currency || r.currency === currency) && (!seller || (r.seller_name ?? "—") === seller)));
  // Una línea por moneda: nunca se cortan ni se suman pesos con dólares.
  const sum = (k: "balance" | "overdue" | "d90" | "deposits") => {
    const list = totals.filter(([, t]) => t[k] > 0);
    if (!list.length) return "—";
    return (
      <span className="block space-y-0.5">
        {list.map(([c, t]) => <span key={c} className={cn("block", list.length > 1 && "text-xl")}>{money(t[k], c)}</span>)}
      </span>
    );
  };
  const nOverdue = customers.filter((r) => r.overdue > 0).length;

  const facet = (get: (r: CustomerAging) => string): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of customers) if (inView(r)) m.set(get(r), (m.get(get(r)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const setAsOf = (v: string) => {
    if (!v) return;
    const p = new URLSearchParams(Object.entries(params).filter(([, x]) => x) as [string, string][]);
    if (v === today) p.delete("al");
    else p.set("al", v);
    router.replace(`?${p.toString()}`);
  };

  const statementHref = (id: string) => `/erp/lists/clientes/${id}/estado-de-cuenta`;
  const amount = (n: number, cur: string) => (n > 0 ? money(n, cur) : <span className="text-(--ink-muted)">—</span>);

  const customerCols: DataColumn<CustomerAging>[] = [
    {
      key: "cliente",
      header: tr("Cliente"),
      card: "title",
      className: "min-w-56",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium text-(--ink)">{r.account_name}</span>
            {isLocked(credit[r.account_id] ?? null) ? <CreditBadge c={credit[r.account_id]} /> : r.credit_blocked ? <Badge tone="danger">{tr("Crédito retenido")}</Badge> : null}
          </span>
          <span className="block truncate text-xs text-(--ink-muted)">{[r.account_code, r.seller_name, r.terms].filter(Boolean).join(" · ")}</span>
          <span className="mt-1.5 block w-40"><AgingBar r={r} /></span>
        </span>
      ),
    },
    ...BUCKETS.map<DataColumn<CustomerAging>>((b) => ({
      key: b,
      header: tl(BUCKET_LABEL[b]),
      align: "right",
      card: "meta",
      className: cn("whitespace-nowrap", b === "d90" && "text-danger"),
      cell: (r) => amount(r.buckets[b], r.currency),
    })),
    {
      key: "saldo",
      header: tr("Saldo"),
      align: "right",
      card: "amount",
      className: "whitespace-nowrap font-medium",
      cell: (r) => (
        <span className="block">
          {money(r.balance, r.currency)}
          {r.limitUsed !== null && <span className={cn("block text-xs font-normal", r.limitUsed > 1 ? "text-danger" : "text-(--ink-muted)")}>{tr("{p}% del límite", { p: Math.round(r.limitUsed * 100) })}</span>}
        </span>
      ),
    },
    {
      key: "anticipos",
      header: tr("Anticipos"),
      align: "right",
      card: "meta",
      className: "whitespace-nowrap",
      cell: (r) => (r.deposits > 0 ? <span className="text-ok">−{money(r.deposits, r.currency)}</span> : <span className="text-(--ink-muted)">—</span>),
    },
  ];

  const docCols: DataColumn<OpenItem>[] = [
    {
      key: "documento",
      header: tr("Documento"),
      card: "title",
      className: "min-w-52",
      cell: (i) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-(--ink)">
            {i.kind === "factura" ? tr("Factura de la remisión {f}", { f: i.delivery_folio ?? "" }) : tr("Anticipo sin aplicar")}
          </span>
          <span className="block truncate text-xs text-(--ink-muted)">
            <Link href={`/erp/sales/pedidos/${i.order_id}`} className="font-mono hover:underline">{tr("Pedido {f}", { f: i.order_folio })}</Link>
            {i.job_name && ` · ${i.job_name}`}
          </span>
        </span>
      ),
    },
    {
      key: "cliente",
      header: tr("Cliente"),
      card: "sub",
      className: "min-w-44",
      cell: (i) => (
        <span className="block min-w-0">
          <span className="block truncate">{i.account_name}</span>
          <span className="block truncate text-xs text-(--ink-muted)">{i.seller_name ?? "—"}</span>
        </span>
      ),
    },
    { key: "fecha", header: tr("Fecha"), card: "meta", className: "whitespace-nowrap", cell: (i) => fmtDate(i.date) },
    {
      key: "vence",
      header: tr("Vence"),
      card: "status",
      className: "whitespace-nowrap",
      cell: (i) => {
        if (i.kind === "anticipo") return <span className="text-(--ink-muted)">—</span>;
        const d = daysPastDue(i, asOf);
        return (
          <span className="block">
            {fmtDate(dueDate(i))}
            <span className={cn("block text-xs", d > 90 ? "text-danger" : d > 0 ? "text-warning" : "text-(--ink-muted)")}>
              {d > 0 ? tr("{n} días vencida", { n: d }) : tr("Por vencer")}
            </span>
          </span>
        );
      },
    },
    { key: "total", header: tr("Total"), align: "right", card: "meta", className: "whitespace-nowrap", cell: (i) => money(i.total, i.currency) },
    { key: "pagado", header: tr("Pagado o aplicado"), align: "right", card: "meta", className: "whitespace-nowrap", cell: (i) => money(i.paid, i.currency) },
    {
      key: "saldo",
      header: tr("Saldo"),
      align: "right",
      card: "amount",
      className: "whitespace-nowrap font-medium",
      cell: (i) => (i.kind === "anticipo" ? <span className="text-ok">−{money(i.balance, i.currency)}</span> : money(i.balance, i.currency)),
    },
  ];

  return (
    <div ref={custPager.top} className="scroll-mt-6">
    <div ref={docPager.top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Cuentas por cobrar")}
        count={counts[view]}
        lead={tr("Lo que los clientes deben de sus facturas, por antigüedad, y los anticipos que aún no cubren ninguna factura. Cada moneda va aparte. Toca un cliente para ver su estado de cuenta.")}
        actions={
          <>
            <label className="flex items-center gap-2 text-sm text-(--ink-muted)">
              {tr("Al día")}
              <Input type="date" value={asOf} max={today} onChange={(e) => setAsOf(e.target.value)} className="w-40" aria-label={tr("Fecha de corte")} />
            </label>
            {canCollect && <ButtonLink href="/erp/accounting/cobros/nuevo">{tr("Registrar cobro")}</ButtonLink>}
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={tr("Por cobrar")} value={sum("balance")} context={tr("{n} clientes con saldo", { n: customers.filter((r) => r.balance > 0).length })} />
        <Kpi label={tr("Vencido")} value={sum("overdue")} attention={nOverdue > 0} context={nOverdue ? tr("{n} clientes", { n: nOverdue }) : tr("Nada vencido")} />
        <Kpi label={tr("Más de 90 días")} value={sum("d90")} attention={totals.some(([, t]) => t.d90 > 0)} context={tr("Revisar con Cobranza")} />
        <Kpi label={tr("Anticipos por aplicar")} value={sum("deposits")} context={tr("Dinero del cliente sin factura")} />
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Filtro de cuentas por cobrar")} />
        <SegmentedControl
          label={tr("Ver")}
          size="sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: "clientes", label: tr("Por cliente") },
            { value: "documentos", label: tr("Por documento") },
          ]}
        />
      </div>
      {customers.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Cliente o código…")} aria-label={tr("Buscar cliente")} />
          </div>
          <FilterSelect label={tr("Vendedor")} value={seller} options={facet((r) => r.seller_name ?? "—")} onChange={setSeller} />
          <FilterSelect label={tr("Moneda")} value={currency} options={facet((r) => r.currency)} onChange={setCurrency} />
          <FilterSelect
            label={tr("Antigüedad")}
            value={bucket}
            options={BUCKETS.map((b) => ({ value: b, label: tl(BUCKET_LABEL[b]), count: customers.filter((r) => inView(r) && r.buckets[b] > 0).length })).filter((o) => o.count > 0)}
            onChange={setBucket}
          />
        </div>
      )}
      {mode === "clientes" ? (
        <DataTable
          rows={custPager.shown}
          columns={customerCols}
          rowKey={(r) => r.key}
          href={canStatement ? (r) => statementHref(r.account_id) : undefined}
          empty={<EmptyState title={view === "anticipos" ? tr("Ningún cliente tiene anticipos por aplicar.") : view === "candado" ? tr("Ningún cliente tiene candado hoy.") : tr("Ningún cliente debe nada a esta fecha.")} description={view === "anticipos" ? undefined : view === "candado" ? tr("Aquí aparecen los clientes con saldo que tienen el crédito retenido, algo vencido más allá de sus días de gracia o que pasan su límite.") : tr("Las facturas de las entregas aparecen aquí hasta que se cobran.")} />}
          footer={
            <PagerFooter {...custPager.footer}>
              {shownCustomers.length > 0 && (
                <span className="tabular-nums">
                  {tr("Total:")}
                  {totalsByCurrency(shownCustomers).map(([c, t]) => (
                    <span key={c} className="ml-2 font-medium text-(--ink)">
                      {money(t.balance, c)}
                      {t.deposits > 0 && <span className="ml-1 font-normal text-ok">({tr("anticipos")} −{money(t.deposits, c)})</span>}
                    </span>
                  ))}
                </span>
              )}
            </PagerFooter>
          }
        />
      ) : (
        <DataTable rows={docPager.shown} columns={docCols} rowKey={(i) => `${i.kind}:${i.id}`} empty={<EmptyState title={tr("No hay documentos con saldo a esta fecha.")} />} footer={<PagerFooter {...docPager.footer} />} />
      )}
    </div>
    </div>
  );
}
