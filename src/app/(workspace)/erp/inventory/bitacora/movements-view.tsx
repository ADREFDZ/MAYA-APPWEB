"use client";

/**
 * Bitácora de movimientos (UX-4, ADR-070): solo crece y no se edita. Filtros rápidos por tipo de movimiento y
 * periodo, la serie abre la ficha de la placa y la referencia enlaza a la remisión o al pedido.
 */
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { Button, EmptyState, SearchInput, cn } from "@/components/ui";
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
const PERIODS: { value: Period; label: string }[] = [
  { value: "hoy", label: "Hoy" },
  { value: "7d", label: "7 días" },
  { value: "mes", label: "Este mes" },
  { value: "todo", label: "Todo" },
];
const mxDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
const timeFmt = dateFormat({ hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
const firstUpper = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const dayFmt = dateFormat({ weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function MovementsView({ initialRows, people, deliveries = {}, orders = {} }: { initialRows: MovementRow[]; people: Record<string, string>; deliveries?: Record<string, string>; orders?: Record<string, string> }) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState("");
  const [kinds, setKinds] = useState<Set<MovementKind>>(new Set());
  const [period, setPeriod] = useState<Period>("todo");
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
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("inventory_movements").select(MOVEMENT_SELECT).order("occurred_at", { ascending: false }).limit(500);
        if (data) setRows(data as unknown as MovementRow[]);
      },
    },
  );

  const today = mxDay(new Date().toISOString());
  const since = useMemo(() => {
    if (period === "hoy") return today;
    if (period === "mes") return `${today.slice(0, 7)}-01`;
    if (period === "7d") return new Date(Date.parse(`${today}T12:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
    return null;
  }, [period, today]);

  const kindCounts = useMemo(() => {
    const m = new Map<MovementKind, number>();
    for (const r of rows) if (!since || mxDay(r.occurred_at) >= since) m.set(r.kind, (m.get(r.kind) ?? 0) + 1);
    return m;
  }, [rows, since]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((m) => {
      if (kinds.size && !kinds.has(m.kind)) return false;
      if (since && mxDay(m.occurred_at) < since) return false;
      if (!q) return true;
      return [m.stock_units?.serial, m.products?.sku, m.products?.name, m.reference, m.notes, m.loc?.code].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, query, kinds, since]);

  const toggleKind = (k: MovementKind) => setKinds((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const filtering = kinds.size > 0 || period !== "todo" || query.trim() !== "";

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

  let lastDay = "";
  return (
    <div className="space-y-4">
      <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Serie, producto, referencia o nota…")} aria-label={tr("Buscar movimientos")} />
      <div className="flex flex-wrap items-center gap-2">
        {([...kindCounts.keys()].sort((a, b) => (kindCounts.get(b) ?? 0) - (kindCounts.get(a) ?? 0))).map((k) => (
          <Button key={k} size="sm" variant={kinds.has(k) ? "activePill" : "pill"} aria-pressed={kinds.has(k)} onClick={() => toggleKind(k)}>
            {tl(MOVEMENT_KIND_LABEL[k]) ?? k} <span className="tabular-nums opacity-70">{kindCounts.get(k)}</span>
          </Button>
        ))}
        <span className="mx-1 h-5 w-px bg-(--border-card)" aria-hidden />
        <div role="group" aria-label={tr("Periodo")} className="flex flex-wrap gap-1">
          {PERIODS.map((p) => (
            <Button key={p.value} size="sm" variant={period === p.value ? "activePill" : "ghost"} aria-pressed={period === p.value} onClick={() => setPeriod(p.value)}>{p.label}</Button>
          ))}
        </div>
        {filtering && <Button size="sm" variant="ghost" onClick={() => { setKinds(new Set()); setPeriod("todo"); setQuery(""); }}>{tr("Limpiar")}</Button>}
        <span className="ml-auto text-xs tabular-nums text-(--ink-muted)">{visible.length} {visible.length === 1 ? "movimiento" : "movimientos"}</span>
      </div>

      {visible.length > 0 ? (
        <div className="overflow-x-auto rounded-(--radius-card) border border-(--border-card) bg-(--surface)">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="border-b border-(--border-card) text-left text-xs text-(--ink-muted)">
              <tr>
                <th className="w-20 px-4 py-2.5 font-medium">{tr("Hora")}</th>
                <th className="px-4 py-2.5 font-medium">{tr("Movimiento")}</th>
                <th className="px-4 py-2.5 font-medium">{tr("Placa")}</th>
                <th className="px-4 py-2.5 text-right font-medium">{tr("Cantidad")}</th>
                <th className="px-4 py-2.5 font-medium">{tr("Quién")}</th>
                <th className="px-4 py-2.5 font-medium">{tr("Referencia")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((m) => {
                const day = mxDay(m.occurred_at);
                const header = day !== lastDay;
                lastDay = day;
                const where = m.kind === "reubicacion" ? whereText(m) : null;
                return (
                  <Fragment key={m.id}>
                    {header && (
                      <tr className="bg-(--surface-subtle)">
                        <td colSpan={6} className="px-4 py-1.5 text-xs font-medium text-(--ink-muted)">{day === today ? "Hoy" : firstUpper(dayFmt.format(new Date(`${day}T12:00:00Z`)))}</td>
                      </tr>
                    )}
                    <tr className={cn("border-t border-(--border-card) align-top", fresh.has(m.id) && "maya-row-flash")}>
                      <td className="whitespace-nowrap px-4 py-2.5 text-xs tabular-nums text-(--ink-muted)">{timeFmt.format(new Date(m.occurred_at))}</td>
                      <td className="px-4 py-2.5"><KindBadge kind={m.kind} />{where && <span className="block pt-1 text-xs text-(--ink-muted)">{where}</span>}</td>
                      <td className="px-4 py-2.5">
                        {m.stock_units?.serial ? (
                          <Link href={`/erp/inventory/busqueda?placa=${m.stock_unit_id}`} className="whitespace-nowrap font-mono text-sm font-medium text-(--ink) hover:underline">{m.stock_units.serial}</Link>
                        ) : "—"}
                        <span className="block max-w-[18rem] truncate text-xs text-(--ink-muted)">{m.products?.name ?? "—"}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums"><QtyCell qty={m.qty} unit={m.unit_code} /></td>
                      <td className="whitespace-nowrap px-4 py-2.5">{m.created_by ? people[m.created_by] ?? "—" : "Sistema"}</td>
                      <td className="px-4 py-2.5 text-xs text-(--ink-muted)">
                        {m.reference ? <span className="block">{reference(m.reference)}</span> : null}
                        {m.notes ? <span className="block">{m.notes}</span> : null}
                        {!m.reference && !m.notes ? "—" : null}
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-(--radius-card) border border-(--border-card) bg-(--surface)">
          <EmptyState title={rows.length ? tr("Ningún movimiento coincide") : tr("Aún no hay movimientos")} description={rows.length ? tr("Prueba con otro periodo o quita filtros.") : tr("Cada entrada, salida, ajuste y remedición de una placa aparece aquí.")} />
        </div>
      )}
      {rows.length >= 500 && <p className="text-xs text-(--ink-muted)">{tr("Se muestran los 500 movimientos más recientes.")}</p>}
    </div>
  );
}
