"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge, EmptyRow, SearchInput, Table, TD, TH, THead, TR, ViewTabs, cn, useListView, viewFromParams, type ListView } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { money } from "../shared";
import { DELIVERY_SELECT, DELIVERY_STATUS_LABEL, DELIVERY_STATUS_TONE, type DeliveryRow } from "../deliveries-shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { dateFormat } from "@/lib/i18n/format";

const dateFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" });
const fmtDate = (d: string) => dateFmt.format(new Date(d.length === 10 ? `${d}T12:00:00` : d));
const TYPE: Record<string, string> = { entrega: "Entrega", recoge: "Recoge", dropship: "Dropship" };

export function DeliveriesView({ initialRows, people, params, topic }: { initialRows: DeliveryRow[]; people: Record<string, string>; params: { estado?: string }; topic: string }) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_LABELS);
  const [rows, setRows] = useState(initialRows);
  const [q, setQ] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());

  // Tiempo real fila por fila: la hoja que cambió (o las del pedido que cambió, para vendedores).
  useRealtime<Record<string, unknown>>(
    [topic],
    async ({ record }) => {
      if (!record?.id) return;
      const isDelivery = typeof record.folio === "string" && String(record.folio).startsWith("SAL");
      const query = realtimeClient().from("sales_deliveries").select(DELIVERY_SELECT);
      const { data } = isDelivery ? await query.eq("id", record.id as string) : await query.eq("order_id", record.id as string);
      if (!data?.length) return;
      const fresh = data as unknown as DeliveryRow[];
      setRows((list) => {
        const next = [...list];
        for (const row of fresh) {
          const i = next.findIndex((r) => r.id === row.id);
          if (i < 0) next.unshift(row);
          else next[i] = row;
        }
        return next;
      });
      setFlash((s) => new Set([...s, ...fresh.map((r) => r.id)]));
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("sales_deliveries").select(DELIVERY_SELECT).order("created_at", { ascending: false }).limit(2000);
        if (data) setRows(data as unknown as DeliveryRow[]);
      },
    },
  );

  const views: ListView<"todas" | "por_surtir" | "surtida" | "entregada", DeliveryRow>[] = [
    { value: "todas", label: tr("Todas") },
    { value: "por_surtir", label: tr("Por surtir"), params: { estado: "por_surtir" }, test: (r) => r.status === "por_surtir" },
    { value: "surtida", label: tr("Listas para salir"), params: { estado: "surtida" }, test: (r) => r.status === "surtida" },
    { value: "entregada", label: tr("Entregadas"), params: { estado: "entregada" }, test: (r) => r.status === "entregada" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (!t) return true;
      const o = r.sales_orders;
      return [r.folio, o?.folio, o?.project_name, o?.customer_po, o?.accounts?.legal_name, o?.accounts?.trade_name, r.received_by_name].some((v) => v?.toLowerCase().includes(t));
    });
  }, [rows, q, inView]);

  return (
    <div className="space-y-4">
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de remisiones")} />
      <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar por folio, pedido, cliente, obra u OC…")} aria-label={tr("Buscar remisiones")} />
      <Table>
        <THead>
          <tr>
            <TH>{tr("Folio")}</TH>
            <TH>{tr("Tipo")}</TH>
            <TH>{tr("Proyecto")}</TH>
            <TH>{tr("Pedido / OC")}</TH>
            <TH>{tr("Cliente (obra)")}</TH>
            <TH>{tr("Ubicación (vendedor)")}</TH>
            <TH>{tr("Fecha")}</TH>
            <TH>{tr("Fecha req.")}</TH>
            <TH>{tr("Salió")}</TH>
            <TH className="text-right">{tr("Saldo pedido")}</TH>
            <TH>{tr("Estado")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => {
            const o = r.sales_orders;
            const bal = o ? Number(o.total) - Number(o.paid_total) : 0;
            return (
              <TR key={r.id} className={cn("align-top", flash.has(r.id) && "maya-row-flash")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
                <TD className="font-mono text-xs font-semibold"><Link href={`/erp/sales/remisiones/${r.id}`} className="hover:underline">{r.folio}</Link></TD>
                <TD className="text-xs">{TYPE[r.fulfillment_type]}</TD>
                <TD className="text-xs">{o?.project_type === "origen" ? "Origen" : "Stock"}</TD>
                <TD className="text-xs"><Link href={`/erp/sales/pedidos/${r.order_id}`} className="font-mono hover:underline">{o?.folio}</Link>{o?.customer_po && <span className="block text-(--ink-muted)">{o.customer_po}</span>}</TD>
                <TD className="max-w-56 text-xs">{o?.accounts ? (o.accounts.trade_name || o.accounts.legal_name) : "—"}{o?.project_name && <span className="block text-(--ink-muted)">{o.project_name}</span>}</TD>
                <TD className="text-xs">{r.warehouses?.code ?? "—"}<span className="block text-(--ink-muted)">{o ? (people[o.owner_id] ?? "—") : ""}</span></TD>
                <TD className="whitespace-nowrap text-xs">{fmtDate(r.created_at)}</TD>
                <TD className="whitespace-nowrap text-xs">{r.requested_date ? fmtDate(r.requested_date) : ""}</TD>
                <TD className="whitespace-nowrap text-xs">{r.delivered_on ? fmtDate(r.delivered_on) : ""}</TD>
                <TD className="whitespace-nowrap text-right text-xs tabular-nums">{o ? money(bal, o.currency_code) : "—"}{r.authorized_at && <span className="block text-(--ink-muted)">{tr("Autorizada")}</span>}</TD>
                <TD><Badge tone={DELIVERY_STATUS_TONE[r.status]}>{tl(DELIVERY_STATUS_LABEL[r.status])}</Badge></TD>
              </TR>
            );
          })}
          {!visible.length && <EmptyRow colSpan={11}>{rows.length ? tr("Nada coincide con el filtro.") : tr("Aún no hay hojas de surtido. Se piden desde el pedido.")}</EmptyRow>}
        </tbody>
      </Table>
    </div>
  );
}
