"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Badge, Button, EmptyRow, Input, SearchInput, SegmentedControl, Table, TD, TH, THead, TR, cn, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { formatQty } from "@/lib/erp/inventory";
import { cancelAdjustment, decideAdjustment } from "../actions";
import { formatWhen } from "../movement-ui";
import { ADJUSTMENT_SELECT, type AdjustmentRow } from "../shared";
import { ADJ_STATUS_LABEL, ADJ_STATUS_TONE } from "../stock-actions";

type Scope = "pendiente" | "todos";

export function AdjustmentsView({ initialRows, people, userId, canApprove }: { initialRows: AdjustmentRow[]; people: Record<string, string>; userId: string; canApprove: boolean }) {
  const toast = useToast();
  const [rows, setRows] = useState(initialRows);
  const [scope, setScope] = useState<Scope>("pendiente");
  const [query, setQuery] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();

  useRealtime<Record<string, unknown>>(
    ["erp:inventory"],
    async ({ table, record }) => {
      if (table !== "inventory_adjustments" || !record) return;
      const { data } = await realtimeClient().from("inventory_adjustments").select(ADJUSTMENT_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return;
      const row = data as unknown as AdjustmentRow;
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
        const { data } = await realtimeClient().from("inventory_adjustments").select(ADJUSTMENT_SELECT).order("requested_at", { ascending: false }).limit(1000);
        if (data) setRows(data as unknown as AdjustmentRow[]);
      },
    },
  );

  const pendingCount = rows.filter((r) => r.status === "pendiente").length;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (scope === "pendiente" && r.status !== "pendiente") return false;
      if (!q) return true;
      return [r.folio, r.stock_units?.serial, r.stock_units?.products?.name, r.stock_units?.products?.sku, r.inventory_adjust_reasons?.name, r.notes].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, scope, query]);

  const decide = (r: AdjustmentRow, approve: boolean) =>
    start(async () => {
      const res = await decideAdjustment(r.id, approve, notes[r.id]);
      if (!res.ok) return void toast.error(res.error);
      toast.ok(approve ? "Ajuste aprobado" : "Ajuste rechazado");
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          label="Ajustes"
          size="sm"
          value={scope}
          onChange={setScope}
          options={[
            { value: "pendiente" as Scope, label: `Por aprobar (${pendingCount})` },
            { value: "todos" as Scope, label: "Todos" },
          ]}
        />
        <div className="min-w-[220px] flex-1">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por folio, serie, material o motivo…" aria-label="Buscar ajustes" />
        </div>
      </div>
      <Table>
        <THead>
          <tr>
            <TH>Folio</TH>
            <TH>Placa</TH>
            <TH>Motivo</TH>
            <TH className="text-right">Cantidad</TH>
            <TH>Propuso</TH>
            <TH>Estado</TH>
            <TH />
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => (
            <TR key={r.id} className={cn(flash.has(r.id) && "maya-row-flash")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
              <TD className="font-mono text-xs">{r.folio}</TD>
              <TD>
                <Link href={`/erp/inventory/busqueda?placa=${r.stock_unit_id}`} className="font-mono text-xs hover:underline">{r.stock_units?.serial ?? "—"}</Link>
                <span className="block text-xs text-(--ink-muted)">{r.stock_units?.products?.name}</span>
              </TD>
              <TD>
                <span className="text-(--ink)">{r.inventory_adjust_reasons?.name ?? r.reason_code}</span>
                {r.notes && <span className="block text-xs text-(--ink-muted)">{r.notes}</span>}
              </TD>
              <TD className="whitespace-nowrap text-right tabular-nums">
                {r.write_off ? "Baja completa" : <span className={Number(r.qty_delta) > 0 ? "text-ok" : "text-danger"}>{Number(r.qty_delta) > 0 ? "+" : "−"}{formatQty(Math.abs(Number(r.qty_delta)), r.unit_code)}</span>}
                <span className="block text-xs text-(--ink-muted)">había {formatQty(r.qty_before, r.unit_code)}</span>
              </TD>
              <TD className="text-sm">
                {r.requested_by === userId ? "Tú" : (people[r.requested_by] ?? "—")}
                <span className="block text-xs text-(--ink-muted)">{formatWhen(r.requested_at)}</span>
              </TD>
              <TD>
                <Badge tone={ADJ_STATUS_TONE[r.status]}>{ADJ_STATUS_LABEL[r.status]}</Badge>
                {r.decided_by && r.status !== "cancelado" && <span className="block text-xs text-(--ink-muted)">{people[r.decided_by] ?? ""}{r.decision_notes ? ` · ${r.decision_notes}` : ""}</span>}
              </TD>
              <TD className="text-right">
                {r.status === "pendiente" && canApprove ? (
                  <div className="flex min-w-[260px] items-center justify-end gap-2">
                    <Input aria-label="Comentario" placeholder="Comentario" value={notes[r.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))} className="h-8 w-32 text-xs" />
                    <Button size="sm" variant="danger" disabled={pending} onClick={() => decide(r, false)}>Rechazar</Button>
                    <Button size="sm" disabled={pending} onClick={() => decide(r, true)}>Aprobar</Button>
                  </div>
                ) : r.status === "pendiente" && r.requested_by === userId ? (
                  <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => { const res = await cancelAdjustment(r.id); if (!res.ok) toast.error(res.error); else toast.ok("Ajuste cancelado"); })}>Cancelar</Button>
                ) : null}
              </TD>
            </TR>
          ))}
          {!visible.length && <EmptyRow colSpan={7}>{scope === "pendiente" ? "No hay ajustes por aprobar." : "Aún no hay ajustes."}</EmptyRow>}
        </tbody>
      </Table>
    </div>
  );
}
