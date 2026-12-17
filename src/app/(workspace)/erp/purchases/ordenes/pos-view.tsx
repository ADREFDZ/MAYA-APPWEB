"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge, EmptyRow, SearchInput, Table, TD, TH, THead, TR, ViewTabs, cn, useListView, viewFromParams, type ListView } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { money } from "../../sales/shared";
import { PO_SELECT, PO_STATUS_LABEL, PO_STATUS_TONE, TRANSIT_LABEL, ageDays, fmtDate, supplierName, type PoRow, type PurchaseCosts, type PurchaseTotals } from "../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

const OPEN = new Set(["emitida", "parcial"]);

/** Lista de OC con las columnas de SPS (P.O.#, fecha, embarque req., antigüedad, SO del proveedor, contenedor…). */
export function PosView({ initialRows, params, showCosts, initialTotals }: { initialRows: PoRow[]; params: { estado?: string }; showCosts: boolean; initialTotals: Record<string, number> }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const [rows, setRows] = useState(initialRows);
  const [totals, setTotals] = useState(initialTotals);
  const [q, setQ] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());

  // Tiempo real fila por fila: la OC que cambió (o la de la SIPL que cambió).
  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    async ({ table, record }) => {
      if (!record?.id || (table !== "purchase_orders" && table !== "supplier_invoices")) return;
      const poId = (table === "purchase_orders" ? record.id : record.po_id) as string;
      const { data } = await realtimeClient().from("purchase_orders").select(PO_SELECT).eq("id", poId).maybeSingle();
      if (!data) return;
      const row = data as unknown as PoRow;
      if (showCosts) {
        // Los importes no viajan en el tiempo real: se piden aparte, solo si la persona puede verlos.
        const { data: c } = await realtimeClient().rpc("erp_purchase_costs", { p_po: poId });
        const total = (c as PurchaseCosts | null)?.po?.total;
        if (total !== undefined) setTotals((t) => ({ ...t, [poId]: Number(total) }));
      }
      setRows((list) => (list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [row, ...list]));
      setFlash((s) => new Set([...s, row.id]));
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("purchase_orders").select(PO_SELECT).order("created_at", { ascending: false }).limit(2000);
        if (data) setRows(data as unknown as PoRow[]);
        if (showCosts) {
          const { data: t } = await realtimeClient().rpc("erp_purchase_totals");
          if (t) setTotals((t as PurchaseTotals).po);
        }
      },
    },
  );

  const views: ListView<"todas" | "abiertas" | "borrador" | "por_autorizar" | "cerradas", PoRow>[] = [
    { value: "todas", label: tr("Todas") },
    { value: "abiertas", label: tr("Abiertas"), params: { estado: "abiertas" }, test: (r) => OPEN.has(r.status) },
    { value: "borrador", label: tr("En borrador"), params: { estado: "borrador" }, test: (r) => r.status === "borrador" },
    { value: "por_autorizar", label: tr("Por autorizar"), params: { estado: "por_autorizar" }, test: (r) => r.status === "por_autorizar" },
    { value: "cerradas", label: tr("Cerradas"), params: { estado: "cerradas" }, test: (r) => r.status === "cerrada" || r.status === "recibida" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (!t) return true;
      return [r.folio, r.supplier_so, r.accounts?.legal_name, r.accounts?.trade_name, ...r.supplier_invoices.flatMap((s) => [s.folio, s.container_number])].some((v) => v?.toLowerCase().includes(t));
    });
  }, [rows, q, inView]);

  return (
    <div className="space-y-4">
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de órdenes de compra")} />
      <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar por OC, proveedor, SO del proveedor, SIPL o contenedor…")} aria-label={tr("Buscar órdenes de compra")} />
      <Table>
        <THead>
          <tr>
            <TH>{tr("OC")}</TH>
            <TH>{tr("Fecha")}</TH>
            <TH>{tr("Embarque req.")}</TH>
            <TH className="text-right">{tr("Antigüedad")}</TH>
            <TH>{tr("Proveedor")}</TH>
            <TH>{tr("SO del proveedor")}</TH>
            <TH>{tr("SIPL · contenedor")}</TH>
            <TH>{tr("Destino")}</TH>
            <TH>{tr("Condiciones")}</TH>
            {showCosts && <TH className="text-right">{tr("Total")}</TH>}
            <TH>{tr("Estado")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => {
            const sipls = r.supplier_invoices.filter((s) => s.status !== "cancelada");
            return (
              <TR key={r.id} className={cn("align-top", flash.has(r.id) && "maya-row-flash")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
                <TD className="font-mono text-xs font-semibold"><Link href={`/erp/purchases/ordenes/${r.id}`} className="hover:underline">{r.folio}</Link></TD>
                <TD className="whitespace-nowrap text-xs">{fmtDate(r.issued_at ?? r.created_at)}</TD>
                <TD className="whitespace-nowrap text-xs">{fmtDate(r.requested_ship_date)}</TD>
                <TD className="text-right text-xs tabular-nums">{OPEN.has(r.status) ? `${ageDays(r.issued_at ?? r.created_at)} d` : ""}</TD>
                <TD className="max-w-56 text-xs">{supplierName(r.accounts)}</TD>
                <TD className="text-xs">{r.supplier_so ?? ""}</TD>
                <TD className="text-xs">
                  {sipls.map((s) => (
                    <span key={s.id} className="block">
                      <Link href={`/erp/purchases/sipl/${s.id}`} className="font-mono hover:underline">{s.folio}</Link>
                      {s.container_number && <span className="text-(--ink-muted)"> · {s.container_number}</span>}
                      {s.status === "capturada" && <span className="text-(--ink-muted)"> · {tl(TRANSIT_LABEL[s.transit_status])}</span>}
                    </span>
                  ))}
                </TD>
                <TD className="text-xs">{r.ship_to?.code ?? "—"}</TD>
                <TD className="max-w-48 text-xs">{r.payment_terms_text ?? ""}</TD>
                {showCosts && <TD className="whitespace-nowrap text-right text-xs tabular-nums">{totals[r.id] !== undefined ? money(totals[r.id], r.currency_code) : "—"}</TD>}
                <TD><Badge tone={PO_STATUS_TONE[r.status]}>{tl(PO_STATUS_LABEL[r.status])}</Badge></TD>
              </TR>
            );
          })}
          {!visible.length && <EmptyRow colSpan={showCosts ? 11 : 10}>{rows.length ? tr("Nada coincide con el filtro.") : tr("Aún no hay órdenes de compra.")}</EmptyRow>}
        </tbody>
      </Table>
    </div>
  );
}
