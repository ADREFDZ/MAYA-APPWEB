"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge, EmptyRow, SearchInput, Table, TD, TH, THead, TR, ViewTabs, cn, useListView, viewFromParams, type ListView } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { money } from "../shared";
import { FULFILLMENT_LABEL, ORDER_SELECT, ORDER_STATUS_LABEL, ORDER_STATUS_TONE, PROJECT_TYPE_LABEL, SEGMENT_LABEL, orderBalance, type OrderRow } from "../orders-shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { dateFormat } from "@/lib/i18n/format";

const dateFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" });
const TYPE_SHORT: Record<string, string> = { entrega: "Entrega", recoge: "Recoge", dropship: "Dropship" };
const dayMs = 86_400_000;
const shortDate = dateFormat({ day: "2-digit", month: "short", timeZone: "America/Mexico_City" });

export function OrdersView({
  initialRows,
  people,
  warehouses,
  userId,
  topic,
  params,
}: {
  initialRows: OrderRow[];
  people: Record<string, string>;
  warehouses: Record<string, string>;
  userId: string;
  topic: string;
  params: { estado?: string; mias?: string };
}) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_LABELS);
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());

  // Tiempo real fila por fila (ADR-026): solo se vuelve a pedir el pedido que cambió.
  useRealtime<Record<string, unknown>>(
    [topic],
    async ({ record }) => {
      if (!record?.id) return;
      const { data } = await realtimeClient().from("sales_orders").select(ORDER_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return;
      const row = data as unknown as OrderRow;
      setRows((list) => {
        const i = list.findIndex((r) => r.id === row.id);
        if (i < 0) return [row, ...list];
        const next = [...list];
        next[i] = row;
        return next;
      });
      setFlash((s) => new Set(s).add(row.id));
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("sales_orders").select(ORDER_SELECT).order("created_at", { ascending: false }).limit(2000);
        if (data) setRows(data as unknown as OrderRow[]);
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

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (!q) return true;
      return [r.folio, r.accounts?.legal_name, r.accounts?.trade_name, r.project_name, r.customer_po, r.quotes?.folio, r.deals?.name].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, query, inView]);

  return (
    <div className="space-y-4">
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de pedidos")} />
      <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Buscar por pedido, cliente, obra, OC del cliente o cotización…")} aria-label={tr("Buscar pedidos")} />
      <Table>
        <THead>
          <tr>
            <TH>{tr("Pedido")}</TH>
            <TH>{tr("Cotización")}</TH>
            <TH>{tr("Fecha")}</TH>
            <TH>{tr("OC cliente")}</TH>
            <TH>{tr("Obra")}</TH>
            <TH>{tr("Tipo")}</TH>
            <TH>{tr("Fecha req.")}</TH>
            <TH>{tr("Segmento")}</TH>
            <TH>{tr("Proyecto")}</TH>
            <TH>{tr("Cliente")}</TH>
            <TH>{tr("Ubicación")}</TH>
            <TH>{tr("Vendedor")}</TH>
            <TH className="text-right">{tr("Días")}</TH>
            <TH className="text-right">{tr("Total")}</TH>
            <TH className="text-right">{tr("Saldo")}</TH>
            <TH>{tr("Estado")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => {
            const open = ["por_confirmar", "confirmado"].includes(r.status);
            return (
              <TR key={r.id} className={cn("align-top", flash.has(r.id) && "maya-row-flash")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
                <TD className="font-mono text-xs font-semibold"><Link href={`/erp/sales/pedidos/${r.id}`} className="hover:underline">{r.folio}</Link></TD>
                <TD className="font-mono text-xs">{r.quotes?.folio ?? "—"}</TD>
                <TD className="whitespace-nowrap text-xs">{dateFmt.format(new Date(r.created_at))}</TD>
                <TD className="text-xs">{r.customer_po ?? ""}</TD>
                <TD className="max-w-48 text-xs font-medium text-(--ink)">{r.project_name ?? "—"}</TD>
                <TD className="text-xs" title={tl(FULFILLMENT_LABEL[r.fulfillment_type])}>{TYPE_SHORT[r.fulfillment_type]}</TD>
                <TD className="whitespace-nowrap text-xs">{r.requested_date ? shortDate.format(new Date(`${r.requested_date}T12:00:00`)) : ""}</TD>
                <TD className="text-xs">{r.end_use_segment ? tl(SEGMENT_LABEL[r.end_use_segment]) : ""}</TD>
                <TD className="text-xs">{r.project_type === "origen" ? "Origen" : "Stock"}</TD>
                <TD className="max-w-56 text-xs">
                  {r.accounts?.trade_name || r.accounts?.legal_name || "—"}
                  {r.accounts?.customer_number && <span className="text-(--ink-muted)"> ({r.accounts.customer_number})</span>}
                  {r.accounts?.credit_blocked && <Badge tone="danger" className="ml-1 px-1.5 py-0 text-xs">{tr("Crédito retenido")}</Badge>}
                </TD>
                <TD className="text-xs">{r.warehouse_id ? (warehouses[r.warehouse_id] ?? "—") : "—"}</TD>
                <TD className="text-xs">
                  <span className="block">{r.owner_id === userId ? tr("Tú") : (people[r.owner_id] ?? "—")}</span>
                  {r.secondary_owner_id && <span className="block text-(--ink-muted)">{r.secondary_owner_id === userId ? tr("Tú") : (people[r.secondary_owner_id] ?? "—")}</span>}
                </TD>
                <TD className="text-right text-xs tabular-nums">{open ? Math.floor((Date.now() - new Date(r.created_at).getTime()) / dayMs) : ""}</TD>
                <TD className="whitespace-nowrap text-right text-xs tabular-nums">{money(r.total, r.currency_code)}{r.currency_code !== "MXN" && <span className="text-(--ink-muted)"> {r.currency_code}</span>}</TD>
                <TD className="whitespace-nowrap text-right text-xs tabular-nums">{r.status === "cancelado" ? "—" : money(orderBalance(r), r.currency_code)}</TD>
                <TD><Badge tone={ORDER_STATUS_TONE[r.status]} title={tl(PROJECT_TYPE_LABEL[r.project_type])}>{tl(ORDER_STATUS_LABEL[r.status])}</Badge></TD>
              </TR>
            );
          })}
          {!visible.length && <EmptyRow colSpan={16}>{rows.length ? tr("Nada coincide con el filtro.") : tr("Aún no hay pedidos. Se crean al aceptar una cotización.")}</EmptyRow>}
        </tbody>
      </Table>
    </div>
  );
}
