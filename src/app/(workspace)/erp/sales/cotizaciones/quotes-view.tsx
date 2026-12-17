"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge, EmptyRow, SearchInput, Table, TD, TH, THead, TR, ViewTabs, cn, useListView, viewFromParams, type ListView } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { QUOTE_SELECT, QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, money, type QuoteRow } from "../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { dateFormat } from "@/lib/i18n/format";

const dateFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" });

export function QuotesView({ initialRows, people, userId, topic, params }: { initialRows: QuoteRow[]; people: Record<string, string>; userId: string; topic: string; params: { estado?: string; mias?: string } }) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_LABELS);
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());

  useRealtime<Record<string, unknown>>(
    [topic],
    async ({ record }) => {
      if (!record?.id) return;
      const { data } = await realtimeClient().from("quotes").select(QUOTE_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return;
      const row = data as unknown as QuoteRow;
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
        const { data } = await realtimeClient().from("quotes").select(QUOTE_SELECT).order("updated_at", { ascending: false }).limit(2000);
        if (data) setRows(data as unknown as QuoteRow[]);
      },
    },
  );

  const views: ListView<"todas" | "mias" | "por_aprobar" | "enviada" | "aceptada", QuoteRow>[] = [
    { value: "todas", label: tr("Todas") },
    { value: "mias", label: tr("Mías"), params: { mias: "1" }, test: (r) => r.owner_id === userId },
    { value: "por_aprobar", label: tr("Descuento por aprobar"), params: { estado: "por_aprobar" }, test: (r) => r.status === "por_aprobar" },
    { value: "enviada", label: tr("Enviadas"), params: { estado: "enviada" }, test: (r) => r.status === "enviada" },
    { value: "aceptada", label: tr("Aceptadas"), params: { estado: "aceptada" }, test: (r) => r.status === "aceptada" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (!q) return true;
      return [r.folio, r.accounts?.legal_name, r.accounts?.trade_name, r.deals?.name, r.deals?.code].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, query, inView]);

  return (
    <div className="space-y-4">
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de cotizaciones")} />
      <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Buscar por folio, cliente o deal…")} aria-label={tr("Buscar cotizaciones")} />
      <Table>
        <THead>
          <tr>
            <TH>{tr("Folio")}</TH>
            <TH>{tr("Cliente")}</TH>
            <TH>{tr("Deal")}</TH>
            <TH>{tr("Vendedor")}</TH>
            <TH className="text-right">{tr("Total")}</TH>
            <TH>{tr("Estado")}</TH>
            <TH>{tr("Actualizada")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => (
            <TR key={r.id} className={cn(flash.has(r.id) && "maya-row-flash")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
              <TD className="font-mono text-xs"><Link href={`/erp/sales/cotizaciones/${r.id}`} className="hover:underline">{r.folio}</Link></TD>
              <TD>{r.accounts?.trade_name || r.accounts?.legal_name || "—"}</TD>
              <TD className="text-sm">{r.deals?.name ?? "—"}</TD>
              <TD className="text-sm">{r.owner_id === userId ? tr("Tú") : (people[r.owner_id] ?? "—")}</TD>
              <TD className="whitespace-nowrap text-right tabular-nums">{money(r.total, r.currency_code)} <span className="text-xs text-(--ink-muted)">{r.currency_code}</span></TD>
              <TD><Badge tone={QUOTE_STATUS_TONE[r.status]}>{tl(QUOTE_STATUS_LABEL[r.status])}</Badge></TD>
              <TD className="whitespace-nowrap text-sm">{dateFmt.format(new Date(r.updated_at))}</TD>
            </TR>
          ))}
          {!visible.length && <EmptyRow colSpan={7}>{rows.length ? tr("Nada coincide con el filtro.") : tr("Aún no hay cotizaciones. Se crean desde el deal.")}</EmptyRow>}
        </tbody>
      </Table>
    </div>
  );
}
