"use client";

import { useMemo, useState } from "react";
import { EmptyRow, SearchInput, Select, Table, TD, TH, THead, TR, cn } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { MOVEMENT_KINDS, MOVEMENT_KIND_LABEL } from "@/lib/erp/inventory";
import { KindBadge, QtyCell, formatWhen, whereText } from "../movement-ui";
import { MOVEMENT_SELECT, type MovementRow } from "../shared";

export function MovementsView({ initialRows, people }: { initialRows: MovementRow[]; people: Record<string, string> }) {
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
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

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((m) => {
      if (kind && m.kind !== kind) return false;
      if (!q) return true;
      return [m.stock_units?.serial, m.products?.sku, m.products?.name, m.reference, m.notes, m.loc?.code].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, query, kind]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[240px] flex-1">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por serie, producto, referencia o ubicación…" aria-label="Buscar movimientos" />
        </div>
        <Select aria-label="Tipo de movimiento" value={kind} onChange={(e) => setKind(e.target.value)} className="h-10 w-48">
          <option value="">Todos los movimientos</option>
          {MOVEMENT_KINDS.map((k) => <option key={k} value={k}>{MOVEMENT_KIND_LABEL[k]}</option>)}
        </Select>
      </div>
      <Table>
        <THead>
          <tr>
            <TH>Fecha</TH>
            <TH>Movimiento</TH>
            <TH>Serie</TH>
            <TH>Producto</TH>
            <TH className="text-right">Cantidad</TH>
            <TH>Ubicación</TH>
            <TH>Quién</TH>
            <TH>Referencia</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((m) => (
            <TR key={m.id} className={cn(fresh.has(m.id) && "maya-row-flash")}>
              <TD className="whitespace-nowrap text-xs text-(--ink-muted)">{formatWhen(m.occurred_at)}</TD>
              <TD><KindBadge kind={m.kind} /></TD>
              <TD className="font-mono text-xs">{m.stock_units?.serial ?? "—"}</TD>
              <TD>
                <span className="text-(--ink)">{m.products?.name ?? "—"}</span>
                {m.products?.sku && <span className="block text-xs text-(--ink-muted)">{m.products.sku}</span>}
              </TD>
              <TD className="text-right tabular-nums whitespace-nowrap"><QtyCell qty={m.qty} unit={m.unit_code} /></TD>
              <TD className="whitespace-nowrap">{whereText(m)}</TD>
              <TD className="text-sm">{m.created_by ? people[m.created_by] ?? "—" : "Sistema"}</TD>
              <TD className="text-sm text-(--ink-muted)">{[m.reference, m.notes].filter(Boolean).join(" · ") || "—"}</TD>
            </TR>
          ))}
          {!visible.length && <EmptyRow colSpan={8}>{rows.length ? "Ningún movimiento coincide." : "Aún no hay movimientos."}</EmptyRow>}
        </tbody>
      </Table>
      {rows.length >= 500 && <p className="text-xs text-(--ink-muted)">Se muestran los 500 movimientos más recientes.</p>}
    </div>
  );
}
