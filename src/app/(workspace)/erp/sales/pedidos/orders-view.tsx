"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge, Button, DataTable, EmptyState, FilterSelect, PageHeader, PagerFooter, SearchInput, SlabStrip, ViewTabs, useListView, usePager, viewFromParams, type DataColumn, type FacetOption, type ListView } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { money } from "../shared";
import { ORDER_SELECT, ORDER_STATUS_TONE, orderBalance, type OrderRow } from "../orders-shared";
import { NO_PROGRESS, ORDER_STEPS, nextStep, orderStep, type OrderProgress } from "@/lib/erp/order-progress";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { dateFormat } from "@/lib/i18n/format";

const shortDate = dateFormat({ day: "2-digit", month: "short", timeZone: "America/Mexico_City" });
const PROGRESS_SELECT = "order_id, selection_signed, selection_sent, invoiced, delivered_count, open_deliveries, ready_to_ship";
const STATUS_SHORT = { por_confirmar: "Por confirmar", confirmado: "Confirmado", cerrado: "Cerrado", cancelado: "Cancelado" } as const;

type Progress = Omit<OrderProgress, "order_id">;

/**
 * Lista de pedidos de venta (rediseño fase 2, ADR-093): siete columnas, la franja de avance del pedido y el
 * próximo paso. En celular cada pedido es una tarjeta. Tiempo real fila por fila (ADR-026).
 */
export function OrdersView({
  initialRows,
  initialProgress,
  people,
  userId,
  topics,
  params,
  loadError,
}: {
  initialRows: OrderRow[];
  /** Avance por pedido (vista `sales_order_progress`); vacío si la vista aún no existe. */
  initialProgress: Record<string, Progress>;
  people: Record<string, string>;
  userId: string;
  /** Canales del pedido y de sus remisiones (para que el avance se mueva al surtir o entregar). */
  topics: string[];
  params: { estado?: string; mias?: string };
  loadError?: boolean;
}) {
  const tr = useTr(ERP_SALES);
  const [rows, setRows] = useState(initialRows);
  const [progress, setProgress] = useState(initialProgress);
  const [query, setQuery] = useState("");
  const [sellerF, setSellerF] = useState("");
  const [currency, setCurrency] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());

  // La marca de «cambió» dura lo que la animación (1.8 s) y se quita sola.
  useEffect(() => {
    if (!flash.size) return;
    const t = setTimeout(() => setFlash(new Set()), 1900);
    return () => clearTimeout(t);
  }, [flash]);

  // Tiempo real fila por fila (ADR-026): solo se vuelve a pedir el pedido que cambió y su avance.
  useRealtime<Record<string, unknown>>(
    topics,
    async ({ record }) => {
      // Llega el pedido o una de sus remisiones: en ambos casos se refresca solo ese pedido.
      const id = (record?.order_id ?? record?.id) as string | undefined;
      if (!id) return;
      const db = realtimeClient();
      const [{ data }, prog] = await Promise.all([
        db.from("sales_orders").select(ORDER_SELECT).eq("id", id).maybeSingle(),
        db.from("sales_order_progress").select(PROGRESS_SELECT).eq("order_id", id).maybeSingle(),
      ]);
      if (!data) return;
      const row = data as unknown as OrderRow;
      setRows((list) => {
        const i = list.findIndex((r) => r.id === row.id);
        if (i < 0) return [row, ...list];
        const next = [...list];
        next[i] = row;
        return next;
      });
      if (prog.data) setProgress((m) => ({ ...m, [id]: prog.data as Progress }));
      setFlash((s) => new Set(s).add(row.id));
    },
    {
      onResync: async () => {
        const db = realtimeClient();
        const [{ data }, prog] = await Promise.all([
          db.from("sales_orders").select(ORDER_SELECT).order("created_at", { ascending: false }).limit(2000),
          db.from("sales_order_progress").select(PROGRESS_SELECT),
        ]);
        if (data) setRows(data as unknown as OrderRow[]);
        if (prog.data) setProgress(Object.fromEntries((prog.data as OrderProgress[]).map(({ order_id, ...p }) => [order_id, p])));
      },
    },
  );

  const views: ListView<"todos" | "abiertos" | "mios" | "cerrados" | "cancelados", OrderRow>[] = [
    { value: "todos", label: tr("Todos") },
    { value: "abiertos", label: tr("Abiertos"), params: { estado: "abiertos" }, test: (r) => ["por_confirmar", "confirmado"].includes(r.status) },
    { value: "mios", label: tr("Míos"), params: { mias: "1" }, test: (r) => r.owner_id === userId || r.secondary_owner_id === userId },
    { value: "cerrados", label: tr("Cerrados"), params: { estado: "cerrados" }, test: (r) => r.status === "cerrado" },
    { value: "cancelados", label: tr("Cancelados"), params: { estado: "cancelados" }, test: (r) => r.status === "cancelado" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const seller = (id: string | null) => (!id ? null : id === userId ? tr("Tú") : (people[id] ?? null));
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (sellerF && seller(r.owner_id) !== sellerF) return false;
      if (currency && r.currency_code !== currency) return false;
      if (!q) return true;
      return [r.folio, r.accounts?.legal_name, r.accounts?.trade_name, r.project_name, r.customer_po, r.quotes?.folio, r.deals?.name].some((v) => v?.toLowerCase().includes(q));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seller depende de people y userId, que no cambian
  }, [rows, query, inView, sellerF, currency]);
  const { top, shown, footer } = usePager(visible, `${query}|${sellerF}|${currency}|${view}`);
  const facet = (get: (r: OrderRow) => string | null): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(query.trim() || sellerF || currency);
  const clearAll = () => { setQuery(""); setSellerF(""); setCurrency(""); };

  const prog = (r: OrderRow) => progress[r.id] ?? NO_PROGRESS;
  const steps = ORDER_STEPS.map((s) => tr(s));
  const customer = (r: OrderRow) => r.accounts?.trade_name || r.accounts?.legal_name || "—";

  const columns: DataColumn<OrderRow>[] = [
    {
      key: "pedido",
      header: tr("Pedido"),
      card: "title",
      className: "w-44",
      cell: (r) => <span className="font-mono text-xs font-semibold text-(--ink)">{r.folio}</span>,
    },
    {
      key: "cliente",
      header: tr("Cliente"),
      card: "sub",
      className: "min-w-52",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="truncate font-medium">{customer(r)}</span>
            {r.accounts?.credit_blocked && <Badge tone="danger" className="shrink-0 px-1.5 py-0 text-xs">{tr("Crédito retenido")}</Badge>}
          </span>
          <span className="block truncate text-xs text-(--ink-muted)">
            {[r.project_name, seller(r.owner_id), shortDate.format(new Date(r.created_at))].filter(Boolean).join(" · ")}
          </span>
        </span>
      ),
    },
    {
      key: "estado",
      header: tr("Estado"),
      card: "status",
      cell: (r) => <Badge tone={ORDER_STATUS_TONE[r.status]}>{tr(STATUS_SHORT[r.status])}</Badge>,
    },
    {
      key: "avance",
      header: tr("Avance"),
      className: "w-36",
      cell: (r) => {
        const step = orderStep(r.status, prog(r));
        if (step === null) return <span className="text-xs text-(--ink-muted)">—</span>;
        const done = r.status === "cerrado";
        return (
          <SlabStrip
            mini
            steps={steps}
            current={done ? steps.length : step}
            label={done ? tr("Pedido cerrado") : `${tr("Paso")} ${step + 1}/${steps.length} · ${steps[step]}`}
            className="w-28"
          />
        );
      },
    },
    {
      key: "total",
      header: tr("Total"),
      align: "right",
      card: "amount",
      cell: (r) => (
        <span className="whitespace-nowrap">
          {money(r.total, r.currency_code)}
          {r.currency_code !== "MXN" && <span className="text-(--ink-muted)"> {r.currency_code}</span>}
        </span>
      ),
    },
    {
      key: "saldo",
      header: tr("Saldo"),
      align: "right",
      card: "meta",
      cell: (r) => {
        if (r.status === "cancelado") return <span className="text-(--ink-muted)">—</span>;
        const b = orderBalance(r);
        return (
          <span className={b > 0.004 ? "whitespace-nowrap text-(--ink)" : "whitespace-nowrap text-(--ink-muted)"}>
            <span className="md:hidden">{tr("Saldo")} </span>
            {money(b, r.currency_code)}
          </span>
        );
      },
    },
    {
      key: "siguiente",
      header: tr("Próximo paso"),
      card: "meta",
      cell: (r) => {
        const n = nextStep(r.status, prog(r), orderBalance(r));
        return n ? <span className="whitespace-nowrap text-xs font-medium text-(--ink)">{tr(n)}</span> : <span className="text-xs text-(--ink-muted)">—</span>;
      },
    },
  ];

  // Suma por moneda de lo que se ve (sin cancelados).
  const sums = useMemo(() => {
    const m = new Map<string, { total: number; balance: number }>();
    for (const r of visible) {
      if (r.status === "cancelado") continue;
      const s = m.get(r.currency_code) ?? { total: 0, balance: 0 };
      s.total += Number(r.total);
      s.balance += orderBalance(r);
      m.set(r.currency_code, s);
    }
    return [...m.entries()];
  }, [visible]);

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader title={tr("Pedidos de venta")} count={counts[view]} lead={tr("Un pedido nace al aceptar la cotización; con el primer anticipo queda confirmado.")} />
      {loadError && <EmptyState compact title={tr("No se pudieron cargar los pedidos.")} />}
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de pedidos")} />
      {rows.length > 0 && (
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-80">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Pedido, cliente, obra, OC o cotización…")} aria-label={tr("Buscar pedidos")} />
        </div>
        <FilterSelect label={tr("Vendedor")} value={sellerF} options={facet((r) => seller(r.owner_id))} onChange={setSellerF} />
        <FilterSelect label={tr("Moneda")} value={currency} options={facet((r) => r.currency_code)} onChange={setCurrency} />
        {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
      </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        href={(r) => `/erp/sales/pedidos/${r.id}`}
        rowClassName={(r) => flash.has(r.id) && "maya-row-flash"}
        empty={
          rows.length ? (
            <EmptyState variant="search" title={tr("Nada coincide con el filtro.")} compact action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay pedidos.")} description={tr("Se crean al aceptar una cotización.")} />
          )
        }
        footer={
          <PagerFooter {...footer}>
            {sums.map(([cur, s]) => (
              <span key={cur} className="tabular-nums">
                {tr("Total")} {money(s.total, cur)} {cur !== "MXN" && cur} · {tr("Saldo")} <span className="font-medium text-(--ink)">{money(s.balance, cur)}</span> {cur !== "MXN" && cur}
              </span>
            ))}
          </PagerFooter>
        }
      />
    </div>
  );
}
