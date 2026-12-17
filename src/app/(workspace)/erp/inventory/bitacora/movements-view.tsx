"use client";

import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { Button, DataTable, EmptyState, FilterSelect, PageHeader, PagerFooter, SearchInput, ViewTabs, cn, useListView, usePager, type DataColumn, type FacetOption, type ListView } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { MOVEMENT_KIND_LABEL, type MovementKind } from "@/lib/erp/inventory";
import { KindBadge, QtyCell, whereText } from "../movement-ui";
import { MOVEMENT_SELECT, type MovementRow } from "../shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { dateFormat } from "@/lib/i18n/format";

type Period = "todo" | "hoy" | "7d" | "mes";
const mxDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
const timeFmt = dateFormat({ hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
const dayFmt = dateFormat({ day: "numeric", month: "short", timeZone: "UTC" });

/**
 * Bitácora de movimientos (ADR-070) con el molde «Lista» (ADR-114): solo crece y no se edita. Pestañas por periodo
 * (Hoy, 7 días, Este mes, Todo), buscador, filtros de movimiento y de quién lo hizo, 50 por página. La serie abre la
 * ficha de la placa y la referencia enlaza a la remisión o al pedido.
 */
export function MovementsView({ initialRows, people, deliveries = {}, orders = {}, loadError }: { initialRows: MovementRow[]; people: Record<string, string>; deliveries?: Record<string, string>; orders?: Record<string, string>; loadError?: boolean }) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [who, setWho] = useState("");
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  // Tiempo real: cada movimiento nuevo llega arriba sin recargar (la bitácora solo crece).
  useRealtime<Record<string, unknown>>(
    ["erp:inventory"],
    async ({ table, op, record }) => {
      if (table !== "inventory_movements" || op !== "INSERT" || !record) return;
      const { data } = await realtimeClient().from("inventory_movements").select(MOVEMENT_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return;
      const row = data as unknown as MovementRow;
      setRows((list) => (list.some((r) => r.id === row.id) ? list : [row, ...list]));
      setFresh((s) => new Set(s).add(row.id));
      window.setTimeout(() => setFresh((s) => { const n = new Set(s); n.delete(row.id); return n; }), 1600);
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("inventory_movements").select(MOVEMENT_SELECT).order("occurred_at", { ascending: false }).limit(500);
        if (data) setRows(data as unknown as MovementRow[]);
      },
    },
  );

  const today = mxDay(new Date().toISOString());
  const sinceOf = (p: Period) => (p === "hoy" ? today : p === "mes" ? `${today.slice(0, 7)}-01` : p === "7d" ? new Date(Date.parse(`${today}T12:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10) : null);
  const views: ListView<Period, MovementRow>[] = (["hoy", "7d", "mes", "todo"] as const).map((p) => ({
    value: p,
    label: p === "hoy" ? tr("Hoy") : p === "7d" ? tr("7 días") : p === "mes" ? tr("Este mes") : tr("Todo"),
    params: p === "todo" ? undefined : { periodo: p },
    test: (m: MovementRow) => { const s = sinceOf(p); return !s || mxDay(m.occurred_at) >= s; },
  }));
  const { view, setView, counts, inView } = useListView(views, "todo", rows);
  const whoOf = (m: MovementRow) => (m.created_by ? people[m.created_by] ?? "—" : tr("Sistema"));

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((m) => {
      if (!inView(m)) return false;
      if (kind && m.kind !== kind) return false;
      if (who && whoOf(m) !== who) return false;
      if (!q) return true;
      return [m.stock_units?.serial, m.products?.sku, m.products?.name, m.reference, m.notes, m.loc?.code].some((v) => v?.toLowerCase().includes(q));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- whoOf depende de people, que no cambia
  }, [rows, query, kind, who, inView]);
  const { top, shown, footer } = usePager(visible, `${view}|${query}|${kind}|${who}`);

  const facet = (get: (m: MovementRow) => string, label: (v: string) => string = (v) => v): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) if (inView(r)) m.set(get(r), (m.get(get(r)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([v, n]) => ({ value: v, label: label(v), count: n }));
  };
  const anyFilter = !!(query.trim() || kind || who);
  const clearAll = () => { setQuery(""); setKind(""); setWho(""); };

  /** Referencia con enlaces: «SAL-000001» → remisión; «pedido 9001» → pedido. */
  const reference = (text: string) => {
    const parts = text.split(/(\bSAL-\d+\b|\bpedido \d+\b)/i);
    return parts.map((p, i) => {
      const del = p.match(/^SAL-\d+$/i) ? deliveries[p] : null;
      const ord = p.match(/^pedido (\d+)$/i);
      const ordId = ord ? orders[ord[1]] : null;
      if (del) return <Link key={i} href={`/erp/sales/remisiones/${del}`} className="font-medium text-(--ink) hover:underline">{p}</Link>;
      if (ordId) return <Link key={i} href={`/erp/sales/pedidos/${ordId}`} className="font-medium text-(--ink) hover:underline">{p}</Link>;
      return <Fragment key={i}>{p}</Fragment>;
    });
  };

  const columns: DataColumn<MovementRow>[] = [
    {
      key: "fecha",
      header: tr("Fecha"),
      card: "meta",
      className: "w-28 whitespace-nowrap",
      cell: (m) => {
        const d = mxDay(m.occurred_at);
        return (
          <span className="block tabular-nums">
            <span className="block">{d === today ? tr("Hoy") : dayFmt.format(new Date(`${d}T12:00:00Z`)).replace(".", "")}</span>
            <span className="block text-xs text-(--ink-muted)">{timeFmt.format(new Date(m.occurred_at))}</span>
          </span>
        );
      },
    },
    {
      key: "movimiento",
      header: tr("Movimiento"),
      card: "status",
      cell: (m) => {
        const where = m.kind === "reubicacion" ? whereText(m) : null;
        return <span className="block"><KindBadge kind={m.kind} />{where && <span className="block pt-1 text-xs text-(--ink-muted)">{where}</span>}</span>;
      },
    },
    {
      key: "placa",
      header: tr("Placa"),
      card: "title",
      className: "min-w-48",
      cell: (m) => (
        <span className="block min-w-0">
          {m.stock_units?.serial ? (
            <Link href={`/erp/inventory/busqueda?placa=${m.stock_unit_id}`} className="whitespace-nowrap font-mono text-xs font-semibold text-(--ink) hover:underline">{m.stock_units.serial}</Link>
          ) : "—"}
          <span className="block max-w-[18rem] truncate text-xs text-(--ink-muted)">{m.products?.name ?? "—"}</span>
        </span>
      ),
    },
    { key: "cantidad", header: tr("Cantidad"), align: "right", card: "amount", className: "whitespace-nowrap tabular-nums", cell: (m) => <QtyCell qty={m.qty} unit={m.unit_code} /> },
    { key: "quien", header: tr("Quién"), card: "sub", className: "whitespace-nowrap", cell: (m) => whoOf(m) },
    {
      key: "referencia",
      header: tr("Referencia"),
      card: "foot",
      className: "min-w-48 text-xs text-(--ink-muted)",
      cell: (m) => (
        <span className="block">
          {m.reference ? <span className="block">{reference(m.reference)}</span> : null}
          {m.notes ? <span className="block">{m.notes}</span> : null}
          {!m.reference && !m.notes ? "—" : null}
        </span>
      ),
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Bitácora de movimientos")}
        count={counts[view]}
        lead={tr("Cada entrada, salida, ajuste y cambio de lugar, con quién y cuándo. No se edita: los errores se corrigen con un ajuste.")}
      />
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Periodo")} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Serie, producto, referencia o nota…")} aria-label={tr("Buscar movimientos")} />
          </div>
          <FilterSelect label={tr("Movimiento")} value={kind} options={facet((m) => m.kind, (v) => tl(MOVEMENT_KIND_LABEL[v as MovementKind]) ?? v)} onChange={setKind} />
          <FilterSelect label={tr("Quién")} value={who} options={facet(whoOf)} onChange={setWho} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(m) => m.id}
        rowClassName={(m) => cn(fresh.has(m.id) && "maya-row-flash")}
        empty={
          loadError ? (
            <EmptyState title={tr("No se pudo cargar la bitácora. Intenta de nuevo.")} />
          ) : rows.length ? (
            <EmptyState variant="search" compact title={tr("Ningún movimiento coincide")} description={tr("Prueba con otro periodo o quita filtros.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay movimientos")} description={tr("Cada entrada, salida, ajuste y remedición de una placa aparece aquí.")} />
          )
        }
        footer={<PagerFooter {...footer}>{rows.length >= 500 && <span>{tr("Se muestran los 500 movimientos más recientes.")}</span>}</PagerFooter>}
      />
    </div>
  );
}
