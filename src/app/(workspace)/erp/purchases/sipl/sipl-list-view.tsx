"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge, Button, EmptyRow, SearchInput, Table, TD, TH, THead, TR, ViewTabs, cn, useListView, viewFromParams, type ListView } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { money } from "../../sales/shared";
import { SIPL_SELECT, SIPL_STATUS_LABEL, SIPL_STATUS_TONE, TRANSIT_LABEL, fmtDate, supplierName, today, type DocsSummary, type PurchaseCosts, type PurchaseTotals, type SiplRow } from "../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

/** Lista de SIPL con las columnas de SPS (SIPL#, OC, factura, contenedor, embarque, estado del viaje, recepción). */
export function SiplListView({ initialRows, params, showCosts, initialTotals, initialDocs }: {
  initialRows: SiplRow[]; params: { estado?: string }; showCosts: boolean; initialTotals: Record<string, number>; initialDocs: Record<string, DocsSummary>;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const [rows, setRows] = useState(initialRows);
  const [totals, setTotals] = useState(initialTotals);
  const [q, setQ] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [docs, setDocs] = useState(initialDocs);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const refreshDocs = async (ids: string[]) => {
    const { data } = await realtimeClient().rpc("erp_sipl_docs_summary", { p_ids: ids });
    if (data) setDocs((d) => ({ ...d, ...Object.fromEntries((data as DocsSummary[]).map((x) => [x.sipl_id, x])) }));
  };

  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    async ({ table, record }) => {
      // Un documento subido, leído o quitado cambia el conteo de esa SIPL (solo esa fila).
      if (table === "sipl_documents" && typeof record?.sipl_id === "string") {
        await refreshDocs([record.sipl_id]);
        return setFlash((s) => new Set([...s, record.sipl_id as string]));
      }
      if (table !== "supplier_invoices" || !record?.id) return;
      void refreshDocs([record.id as string]);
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
        if (data) {
          setRows(data as unknown as SiplRow[]);
          const ids = (data as { id: string }[]).map((r) => r.id);
          if (ids.length) await refreshDocs(ids);
        }
        if (showCosts) {
          const { data: t } = await realtimeClient().rpc("erp_purchase_totals");
          if (t) setTotals((t as PurchaseTotals).sipl);
        }
      },
    },
  );

  const views: ListView<"todas" | "transito" | "recibidas", SiplRow>[] = [
    { value: "todas", label: tr("Todas") },
    { value: "transito", label: tr("Sin recibir"), params: { estado: "transito" }, test: (r) => r.status === "capturada" },
    { value: "recibidas", label: tr("Recibidas"), params: { estado: "recibidas" }, test: (r) => r.status === "recibida" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (onlyMissing && !(r.status === "capturada" && (docs[r.id]?.missing_before ?? 0) > 0)) return false;
      if (!t) return true;
      return [r.folio, r.purchase_orders?.folio, r.invoice_number, r.container_number, r.purchase_orders?.supplier_so, r.accounts?.legal_name, r.accounts?.trade_name, r.freight_forwarder].some((v) => v?.toLowerCase().includes(t));
    });
  }, [rows, q, inView, onlyMissing, docs]);

  return (
    <div className="space-y-4">
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de facturas y packing lists")} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1"><SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar por SIPL, OC, factura, contenedor o proveedor…")} aria-label={tr("Buscar SIPL")} /></div>
        <Button size="sm" variant={onlyMissing ? "activePill" : "pill"} aria-pressed={onlyMissing} onClick={() => setOnlyMissing((x) => !x)}>
          {tr("Con documentos pendientes")}
        </Button>
      </div>
      <Table className="[&_td]:px-3 [&_th]:px-3">
        <THead>
          <tr>
            <TH>{tr("SIPL")}</TH>
            <TH>{tr("OC")}</TH>
            <TH>{tr("Factura")}</TH>
            <TH>{tr("Proveedor")}</TH>
            <TH>{tr("Contenedor")}</TH>
            <TH>{tr("B/L")}</TH>
            <TH>{tr("ETA")}</TH>
            <TH>{tr("Viaje")}</TH>
            {showCosts && <TH className="text-right">{tr("Importe")}</TH>}
            <TH>{tr("Documentos")}</TH>
            <TH>{tr("Estado")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => (
            <TR key={r.id} className={cn("align-top", flash.has(r.id) && "maya-row-flash")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
              <TD className="font-mono text-xs font-semibold"><Link href={`/erp/purchases/sipl/${r.id}`} className="hover:underline">{r.folio}</Link></TD>
              <TD className="font-mono text-xs"><Link href={`/erp/purchases/ordenes/${r.po_id}`} className="hover:underline">{r.purchase_orders?.folio}</Link></TD>
              <TD className="whitespace-nowrap text-xs">{r.invoice_number ?? ""}{r.invoice_date && <span className="block text-(--ink-muted)">{fmtDate(r.invoice_date)}</span>}</TD>
              <TD className="max-w-56 text-xs">{supplierName(r.accounts)}</TD>
              <TD className="text-xs">{r.container_number ?? ""}{r.freight_forwarder && <span className="block text-(--ink-muted)">{r.freight_forwarder}</span>}</TD>
              <TD className="whitespace-nowrap text-xs">{r.bl_date ? fmtDate(r.bl_date) : ""}</TD>
              <TD className="whitespace-nowrap text-xs">{r.eta ? fmtDate(r.eta) : ""}</TD>
              <TD className="min-w-20 text-xs">{r.status === "capturada" ? tl(TRANSIT_LABEL[r.transit_status]) : ""}</TD>
              {showCosts && <TD className="whitespace-nowrap text-right text-xs tabular-nums">{totals[r.id] !== undefined ? money(totals[r.id], r.currency_code) : "—"}</TD>}
              <TD className="whitespace-nowrap"><DocsChip s={docs[r.id]} row={r} /></TD>
              <TD>
                <Badge tone={SIPL_STATUS_TONE[r.status]} className="whitespace-nowrap">{tl(SIPL_STATUS_LABEL[r.status])}</Badge>
                {r.received_on && <span className="mt-0.5 block whitespace-nowrap text-xs text-(--ink-muted)">{fmtDate(r.received_on)}</span>}
              </TD>
            </TR>
          ))}
          {!visible.length && <EmptyRow colSpan={showCosts ? 11 : 10}>{rows.length ? tr("Nada coincide con el filtro.") : tr("Aún no hay SIPL. Se crean desde la orden de compra.")}</EmptyRow>}
        </tbody>
      </Table>
    </div>
  );
}

/** «4 de 6» documentos obligatorios. Ámbar: faltan de los de antes de llegar y llega en 7 días o menos. */
function DocsChip({ s, row }: { s: DocsSummary | undefined; row: SiplRow }) {
  const tr = useTr(ERP_PURCHASES);
  if (!s) return null;
  const review = s.to_review > 0 ? <Badge tone="info" className="ml-1">{tr("{n} por revisar", { n: s.to_review })}</Badge> : null;
  if (!s.required_total) return s.files ? <><span className="text-xs text-(--ink-muted)">{s.files === 1 ? tr("1 archivo") : tr("{n} archivos", { n: s.files })}</span>{review}</> : null;
  const days = row.eta ? Math.round((new Date(`${row.eta}T12:00:00`).getTime() - new Date(`${today()}T12:00:00`).getTime()) / 86_400_000) : null;
  const tone = s.required_done === s.required_total ? "ok" : row.status === "capturada" && s.missing_before > 0 && days !== null && days <= 7 ? "warning" : "neutral";
  return <><Badge tone={tone}>{tr("{a} de {b}", { a: s.required_done, b: s.required_total })}</Badge>{review}</>;
}
