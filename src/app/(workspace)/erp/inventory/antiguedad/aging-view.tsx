"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Card, EmptyRow, SearchInput, Table, TD, TH, THead, TR } from "@/components/ui";
import { formatMoney, formatQty } from "@/lib/erp/inventory";

export type AgingUnit = { id: string; product_id: string; product_name: string; sku: string; unit_code: string; received_on: string | null; created_at: string; qty_on_hand: number; status: string; warehouse_code: string | null };

/** Rangos de días, como el reporte de SPS. */
const BUCKETS = [
  { key: "b0", label: "0–90 días", max: 90 },
  { key: "b1", label: "91–180", max: 180 },
  { key: "b2", label: "181–365", max: 365 },
  { key: "b3", label: "1–2 años", max: 730 },
  { key: "b4", label: "Más de 2 años", max: Infinity },
] as const;
type BucketKey = (typeof BUCKETS)[number]["key"];
const DAY = 86_400_000;

type Row = { product_id: string; name: string; sku: string; unit: string; slabs: number; qty: number; value: number; currency: string | null; oldest: number; byBucket: Record<BucketKey, number>; avgDays: number };

export function AgingView({ units, costs }: { units: AgingUnit[]; costs: Record<string, { landed: number; currency: string }> | null }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"oldest" | "qty" | "value" | "name">("oldest");
  const [today] = useState(() => Date.now());

  const { rows, totals } = useMemo(() => {
    const map = new Map<string, Row & { daySum: number }>();
    const totals = { qty: Object.fromEntries(BUCKETS.map((b) => [b.key, 0])) as Record<BucketKey, number>, value: 0, slabs: 0 };
    for (const u of units) {
      const since = new Date(u.received_on ? `${u.received_on}T12:00:00` : u.created_at).getTime();
      const days = Math.max(0, Math.floor((today - since) / DAY));
      const bucket = BUCKETS.find((b) => days <= b.max)!.key;
      const qty = Number(u.qty_on_hand);
      const c = costs?.[u.id];
      const r = map.get(u.product_id) ?? { product_id: u.product_id, name: u.product_name, sku: u.sku, unit: u.unit_code, slabs: 0, qty: 0, value: 0, currency: null, oldest: 0, avgDays: 0, daySum: 0, byBucket: Object.fromEntries(BUCKETS.map((b) => [b.key, 0])) as Record<BucketKey, number> };
      r.slabs += 1;
      r.qty += qty;
      r.byBucket[bucket] += qty;
      r.oldest = Math.max(r.oldest, days);
      r.daySum += days * qty;
      if (c) {
        r.value += c.landed * qty;
        r.currency = c.currency;
        totals.value += c.landed * qty;
      }
      totals.qty[bucket] += qty;
      totals.slabs += 1;
      map.set(u.product_id, r);
    }
    const rows = [...map.values()].map((r) => ({ ...r, avgDays: r.qty ? Math.round(r.daySum / r.qty) : 0 }));
    return { rows, totals };
  }, [units, costs, today]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q))
      .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name, "es") : sort === "qty" ? b.qty - a.qty : sort === "value" ? b.value - a.value : b.avgDays - a.avgDays));
  }, [rows, query, sort]);
  const totalQty = BUCKETS.reduce((a, b) => a + totals.qty[b.key], 0);
  const currency = rows.find((r) => r.currency)?.currency ?? "MXN";

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-5">
        {BUCKETS.map((b) => (
          <Card key={b.key} className="p-4">
            <p className="text-xs text-(--ink-muted)">{b.label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-(--ink)">{formatQty(totals.qty[b.key], "M2")}</p>
            <p className="text-xs tabular-nums text-(--ink-muted)">{totalQty ? Math.round((totals.qty[b.key] / totalQty) * 100) : 0}% del inventario</p>
          </Card>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar material o SKU…" aria-label="Buscar" className="max-w-sm" />
        <div className="flex items-center gap-2 text-sm text-(--ink-muted)">
          Ordenar por
          <select aria-label="Ordenar" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="rounded-full border border-(--border-card) bg-white px-3 py-1.5 text-sm text-(--ink)">
            <option value="oldest">Más días en bodega</option>
            <option value="qty">Más cantidad</option>
            {costs && <option value="value">Más valor</option>}
            <option value="name">Nombre</option>
          </select>
        </div>
      </div>
      <Table>
        <THead>
          <tr>
            <TH>Producto</TH>
            <TH className="text-right">Placas</TH>
            {BUCKETS.map((b) => <TH key={b.key} className="text-right">{b.label}</TH>)}
            <TH className="text-right">Total</TH>
            <TH className="text-right">Días promedio</TH>
            <TH className="text-right">Más antigua</TH>
            {costs && <TH className="text-right">Valor (costo aterrizado)</TH>}
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => (
            <TR key={r.product_id}>
              <TD>
                <Link href={`/erp/lists/productos/${r.product_id}`} className="font-medium text-(--ink) hover:underline">{r.name}</Link>
                <span className="block font-mono text-xs text-(--ink-muted)">{r.sku}</span>
              </TD>
              <TD className="text-right tabular-nums">{r.slabs}</TD>
              {BUCKETS.map((b) => (
                <TD key={b.key} className={`whitespace-nowrap text-right tabular-nums ${r.byBucket[b.key] ? "" : "text-(--ink-muted)"}`}>{r.byBucket[b.key] ? formatQty(r.byBucket[b.key], r.unit) : "—"}</TD>
              ))}
              <TD className="whitespace-nowrap text-right font-medium tabular-nums">{formatQty(r.qty, r.unit)}</TD>
              <TD className="text-right tabular-nums">{r.avgDays}</TD>
              <TD className="whitespace-nowrap text-right tabular-nums">{r.oldest} días</TD>
              {costs && <TD className="text-right tabular-nums">{r.currency ? formatMoney(r.value, r.currency) : "—"}</TD>}
            </TR>
          ))}
          {!visible.length && <EmptyRow colSpan={costs ? 11 : 10}>{rows.length ? "Ningún material coincide." : "No hay inventario en bodega."}</EmptyRow>}
        </tbody>
      </Table>
      {costs && totals.value > 0 && <p className="text-right text-sm text-(--ink-muted)">Valor total a costo aterrizado: <span className="font-semibold text-(--ink)">{formatMoney(totals.value, currency)}</span></p>}
    </div>
  );
}
