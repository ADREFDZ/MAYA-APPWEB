"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Badge,
  Button,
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
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { CLAIM_OPEN, CLAIM_REQUEST_LABEL, CLAIM_SELECT, CLAIM_STATUS_LABEL, CLAIM_STATUS_TONE, creditSign, daysSince, type ClaimRow } from "@/lib/erp/claims";
import { money } from "../../sales/shared";
import { fmtDate, supplierName } from "../shared";

type Row = ClaimRow & { supplier_claim_lines: { count: number }[] };
type Tab = "abiertos" | "aceptados" | "rechazados" | "cancelados";
const SELECT = `${CLAIM_SELECT}, supplier_claim_lines(count)`;

/**
 * Reclamos al proveedor con el molde «Lista»: abiertos (borrador, enviados y por reponer), aceptados o repuestos,
 * rechazados y cancelados; buscador y filtros de proveedor y moneda; cuántos días lleva cada envío. Tiempo real.
 */
export function ClaimsView({ initialRows, params, loadError }: { initialRows: Row[]; params: Record<string, string | undefined>; loadError?: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const [rows, setRows] = useState(initialRows);
  const [q, setQ] = useState("");
  const [supplier, setSupplier] = useState("");
  const [currency, setCurrency] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());
  useRealtime<Record<string, unknown>>(["erp:purchasing:all"], async ({ table, record }) => {
    if (table !== "supplier_claims" || !record?.id) return;
    const { data } = await realtimeClient().from("supplier_claims").select(SELECT).eq("id", record.id as string).maybeSingle();
    if (!data) return;
    const row = data as unknown as Row;
    setRows((l) => (l.some((r) => r.id === row.id) ? l.map((r) => (r.id === row.id ? row : r)) : [row, ...l]));
    setFlash((s) => new Set([...s, row.id]));
    window.setTimeout(() => setFlash((s) => { const n = new Set(s); n.delete(row.id); return n; }), 1600);
  }, {
    onResync: async () => {
      const { data } = await realtimeClient().from("supplier_claims").select(SELECT).order("created_at", { ascending: false }).limit(2000);
      if (data) setRows(data as unknown as Row[]);
    },
  });

  const views: ListView<Tab, Row>[] = [
    { value: "abiertos", label: tr("Abiertos"), test: (r) => CLAIM_OPEN.includes(r.status) },
    { value: "aceptados", label: tr("Aceptados"), params: { filtro: "aceptados" }, test: (r) => ["aceptado", "repuesto", "aplicado"].includes(r.status) },
    { value: "rechazados", label: tr("Rechazados"), params: { filtro: "rechazados" }, test: (r) => r.status === "rechazado" },
    { value: "cancelados", label: tr("Cancelados"), params: { filtro: "cancelados" }, test: (r) => r.status === "cancelado" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);
  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (supplier && supplierName(r.accounts) !== supplier) return false;
      if (currency && r.currency_code !== currency) return false;
      if (!s) return true;
      return [r.folio, r.supplier_ref, r.accounts?.legal_name, r.accounts?.trade_name, r.sipl?.folio, r.purchase_orders?.folio].some((v) => v?.toLowerCase().includes(s));
    });
  }, [rows, q, inView, supplier, currency]);
  const { top, shown, footer } = usePager(visible, `${q}|${supplier}|${currency}|${view}`);
  const facet = (get: (r: Row) => string | null | undefined): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v && v !== "—") m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(q.trim() || supplier || currency);
  const clearAll = () => { setQ(""); setSupplier(""); setCurrency(""); };
  const byCur = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of visible) m.set(r.currency_code, (m.get(r.currency_code) ?? 0) + Number(r.total));
    return [...m.entries()];
  }, [visible]);

  const columns: DataColumn<Row>[] = [
    {
      key: "folio", header: tr("Reclamo"), card: "title", className: "w-32",
      cell: (r) => (
        <span className="block">
          <span className="block font-mono text-xs font-semibold text-(--ink)">{r.folio}</span>
          <span className="block text-xs text-(--ink-muted) max-md:hidden">{fmtDate(r.created_at)}</span>
        </span>
      ),
    },
    {
      key: "proveedor", header: tr("Proveedor"), card: "sub", className: "min-w-52",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium">{supplierName(r.accounts)}</span>
          <span className="block truncate text-xs text-(--ink-muted)">
            {[r.sipl ? tr("SIPL {f}", { f: r.sipl.folio }) : null, r.purchase_orders ? tr("OC {f}", { f: r.purchase_orders.folio }) : null, tl(CLAIM_REQUEST_LABEL[r.request])].filter(Boolean).join(" · ")}
          </span>
        </span>
      ),
    },
    {
      key: "placas", header: tr("Placas"), card: "meta", className: "w-20 tabular-nums",
      cell: (r) => r.supplier_claim_lines?.[0]?.count ?? 0,
    },
    {
      key: "monto", header: tr("Importe"), align: "right", card: "amount", className: "whitespace-nowrap",
      cell: (r) => (
        <span className="block">
          {creditSign(r.total)}{money(r.total, r.currency_code)}
          {r.accepted_amount !== null && Number(r.accepted_amount) !== Number(r.total) && <span className="block text-xs font-normal text-(--ink-muted)">{tr("aceptó −{m}", { m: money(r.accepted_amount, r.currency_code) })}</span>}
        </span>
      ),
    },
    {
      key: "estado", header: tr("Estado"), card: "status",
      cell: (r) => {
        const d = r.status === "enviado" ? daysSince(r.sent_at) : null;
        return <Badge tone={d !== null && d >= 7 ? "danger" : CLAIM_STATUS_TONE[r.status]}>{d !== null ? (d === 0 ? tr("Enviado hoy") : tr("Enviado · {n} días", { n: d })) : tl(CLAIM_STATUS_LABEL[r.status])}</Badge>;
      },
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Reclamos al proveedor")}
        count={counts[view]}
        lead={tr("Placas que no llegaron o llegaron dañadas. Se crean desde la SIPL recibida.")}
      />
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Filtro de reclamos")} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar folio, proveedor, SIPL…")} aria-label={tr("Buscar reclamos")} />
          </div>
          <FilterSelect label={tr("Proveedor")} value={supplier} options={facet((r) => supplierName(r.accounts))} onChange={setSupplier} />
          <FilterSelect label={tr("Moneda")} value={currency} options={facet((r) => r.currency_code)} onChange={setCurrency} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        href={(r) => `/erp/purchases/reclamos/${r.id}`}
        rowClassName={(r) => cn(r.status === "cancelado" && "opacity-60", flash.has(r.id) && "maya-row-flash")}
        empty={
          loadError ? (
            <EmptyState title={tr("No se pudieron cargar los reclamos")} description={tr("Recarga la página; si sigue igual, avisa a Sistemas.")} />
          ) : rows.length ? (
            <EmptyState variant="search" compact title={view === "abiertos" && !anyFilter ? tr("No hay reclamos abiertos.") : tr("Ningún reclamo coincide con la búsqueda.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay reclamos")} description={<>{tr("Se crean desde la SIPL cuando Almacén marca placas faltantes o dañadas al recibir.")} <Link href="/erp/purchases/sipl" className="underline">{tr("Ver SIPL")}</Link></>} />
          )
        }
        footer={
          <PagerFooter {...footer}>
            {byCur.length > 0 && (
              <span className="tabular-nums">{tr("Total:")}{byCur.map(([c, v]) => <span key={c} className="ml-2 font-medium text-(--ink)">{creditSign(v)}{money(v, c)}</span>)}</span>
            )}
          </PagerFooter>
        }
      />
    </div>
  );
}
