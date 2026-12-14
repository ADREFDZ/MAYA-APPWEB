"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge, EmptyRow, SearchInput, Table, TD, TH, THead, TR, cn } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { money } from "../../sales/shared";
import { SIPL_SELECT, SIPL_STATUS_LABEL, SIPL_STATUS_TONE, TRANSIT_LABEL, fmtDate, supplierName, type PurchaseCosts, type PurchaseTotals, type SiplRow } from "../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

/** Lista de SIPL con las columnas de SPS (SIPL#, OC, factura, contenedor, embarque, estado del viaje, recepción). */
export function SiplListView({ initialRows, estado, showCosts, initialTotals }: { initialRows: SiplRow[]; estado: string | null; showCosts: boolean; initialTotals: Record<string, number> }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const [rows, setRows] = useState(initialRows);
  const [totals, setTotals] = useState(initialTotals);
  const [q, setQ] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());

  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    async ({ table, record }) => {
      if (table !== "supplier_invoices" || !record?.id) return;
      const { data } = await realtimeClient().from("supplier_invoices").select(SIPL_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return;
      const row = data as unknown as SiplRow;
      if (showCosts) {
        const { data: c } = await realtimeClient().rpc("erp_purchase_costs", { p_po: row.po_id });
        const total = (c as PurchaseCosts | null)?.sipls?.[row.id]?.total;
        if (total !== undefined) setTotals((t) => ({ ...t, [row.id]: Number(total) }));
      }
      setRows((list) => (list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [row, ...list]));
      setFlash((s) => new Set([...s, row.id]));
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("supplier_invoices").select(SIPL_SELECT).order("created_at", { ascending: false }).limit(2000);
        if (data) setRows(data as unknown as SiplRow[]);
        if (showCosts) {
          const { data: t } = await realtimeClient().rpc("erp_purchase_totals");
          if (t) setTotals((t as PurchaseTotals).sipl);
        }
      },
    },
  );

  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (estado === "transito" && r.status !== "capturada") return false;
      if (estado === "recibidas" && r.status !== "recibida") return false;
      if (!t) return true;
      return [r.folio, r.purchase_orders?.folio, r.invoice_number, r.container_number, r.purchase_orders?.supplier_so, r.accounts?.legal_name, r.accounts?.trade_name, r.freight_forwarder].some((v) => v?.toLowerCase().includes(t));
    });
  }, [rows, q, estado]);

  return (
    <div className="space-y-4">
      <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar por SIPL, OC, factura, contenedor o proveedor…")} aria-label={tr("Buscar SIPL")} />
      <Table>
        <THead>
          <tr>
            <TH>{tr("SIPL")}</TH>
            <TH>{tr("OC")}</TH>
            <TH>{tr("Factura")}</TH>
            <TH>{tr("Proveedor")}</TH>
            <TH>{tr("Contenedor")}</TH>
            <TH>{tr("Embarque (B/L)")}</TH>
            <TH>{tr("ETA")}</TH>
            <TH>{tr("Viaje")}</TH>
            <TH>{tr("Recibida")}</TH>
            {showCosts && <TH className="text-right">{tr("Importe")}</TH>}
            <TH>{tr("Estado")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => (
            <TR key={r.id} className={cn("align-top", flash.has(r.id) && "maya-row-flash")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
              <TD className="font-mono text-xs font-semibold"><Link href={`/erp/purchases/sipl/${r.id}`} className="hover:underline">{r.folio}</Link></TD>
              <TD className="font-mono text-xs"><Link href={`/erp/purchases/ordenes/${r.po_id}`} className="hover:underline">{r.purchase_orders?.folio}</Link></TD>
              <TD className="text-xs">{r.invoice_number ?? ""}{r.invoice_date && <span className="block text-(--ink-muted)">{fmtDate(r.invoice_date)}</span>}</TD>
              <TD className="max-w-56 text-xs">{supplierName(r.accounts)}</TD>
              <TD className="text-xs">{r.container_number ?? ""}{r.freight_forwarder && <span className="block text-(--ink-muted)">{r.freight_forwarder}</span>}</TD>
              <TD className="whitespace-nowrap text-xs">{r.bl_date ? fmtDate(r.bl_date) : ""}</TD>
              <TD className="whitespace-nowrap text-xs">{r.eta ? fmtDate(r.eta) : ""}</TD>
              <TD className="text-xs">{r.status === "capturada" ? tl(TRANSIT_LABEL[r.transit_status]) : ""}</TD>
              <TD className="whitespace-nowrap text-xs">{r.received_on ? fmtDate(r.received_on) : ""}</TD>
              {showCosts && <TD className="whitespace-nowrap text-right text-xs tabular-nums">{totals[r.id] !== undefined ? money(totals[r.id], r.currency_code) : "—"}</TD>}
              <TD><Badge tone={SIPL_STATUS_TONE[r.status]}>{tl(SIPL_STATUS_LABEL[r.status])}</Badge></TD>
            </TR>
          ))}
          {!visible.length && <EmptyRow colSpan={showCosts ? 11 : 10}>{rows.length ? tr("Nada coincide con el filtro.") : tr("Aún no hay SIPL. Se crean desde la orden de compra.")}</EmptyRow>}
        </tbody>
      </Table>
    </div>
  );
}
