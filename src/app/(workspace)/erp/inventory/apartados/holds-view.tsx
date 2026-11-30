"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Badge, Button, EmptyRow, SearchInput, SegmentedControl, Table, TD, TH, THead, TR, cn, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { releaseHold } from "../actions";
import { formatWhen } from "../movement-ui";
import { HOLD_SELECT, type HoldRow } from "../shared";

type Scope = "mine" | "active" | "released";

export function HoldsView({ initialRows, people, userId, canHold, releaseAny }: { initialRows: HoldRow[]; people: Record<string, string>; userId: string; canHold: boolean; releaseAny: boolean }) {
  const toast = useToast();
  const [rows, setRows] = useState(initialRows);
  const [scope, setScope] = useState<Scope>(canHold && !releaseAny ? "mine" : "active");
  const [query, setQuery] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();

  // Tiempo real: solo la fila del apartado que cambió.
  useRealtime<Record<string, unknown>>(
    ["erp:inventory"],
    async ({ table, record }) => {
      if (table !== "stock_holds" || !record) return;
      const { data } = await realtimeClient().from("stock_holds").select(HOLD_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return;
      const row = data as unknown as HoldRow;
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
        const { data } = await realtimeClient().from("stock_holds").select(HOLD_SELECT).order("created_at", { ascending: false }).limit(1000);
        if (data) setRows(data as unknown as HoldRow[]);
      },
    },
  );

  const counts = useMemo(() => ({
    mine: rows.filter((r) => r.status === "activo" && r.held_by === userId).length,
    active: rows.filter((r) => r.status === "activo").length,
  }), [rows, userId]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (scope === "mine" && !(r.status === "activo" && r.held_by === userId)) return false;
      if (scope === "active" && r.status !== "activo") return false;
      if (scope === "released" && r.status !== "liberado") return false;
      if (!q) return true;
      return [r.customer_name, r.project, r.stock_units?.serial, r.stock_units?.products?.name, r.stock_units?.products?.sku, people[r.held_by]].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, scope, query, userId, people]);

  const release = (r: HoldRow) =>
    start(async () => {
      const res = await releaseHold(r.id);
      if (!res.ok) return void toast.error(res.error);
      toast.ok("Apartado liberado");
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          label="Apartados"
          size="sm"
          value={scope}
          onChange={setScope}
          options={[
            ...(canHold ? [{ value: "mine" as Scope, label: `Mis apartados (${counts.mine})` }] : []),
            { value: "active" as Scope, label: `Todos los activos (${counts.active})` },
            { value: "released" as Scope, label: "Liberados" },
          ]}
        />
        <div className="min-w-[220px] flex-1">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por cliente, proyecto, serie o material…" aria-label="Buscar apartados" />
        </div>
      </div>
      <Table>
        <THead>
          <tr>
            <TH>Serie</TH>
            <TH>Material</TH>
            <TH>Cliente</TH>
            <TH>Apartó</TH>
            <TH>Desde</TH>
            <TH>{scope === "released" ? "Liberado" : ""}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => {
            const mine = r.held_by === userId;
            const canRelease = r.status === "activo" && (releaseAny || (mine && canHold));
            return (
              <TR key={r.id} className={cn(flash.has(r.id) && "maya-row-flash")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
                <TD className="font-mono text-xs">
                  <Link href={`/erp/inventory/busqueda?placa=${r.stock_unit_id}`} className="hover:underline">{r.stock_units?.serial ?? "—"}</Link>
                </TD>
                <TD>
                  <span className="font-medium text-(--ink)">{r.stock_units?.products?.name ?? "—"}</span>
                  <span className="block text-xs text-(--ink-muted)">{r.stock_units?.products?.sku}{r.stock_units?.block ? ` · Bloque ${r.stock_units.block}` : ""}</span>
                </TD>
                <TD>
                  <span className="text-(--ink)">{r.customer_name}</span>
                  {r.project && <span className="block text-xs text-(--ink-muted)">{r.project}</span>}
                </TD>
                <TD className="text-sm">{mine ? "Tú" : (people[r.held_by] ?? "—")}</TD>
                <TD className="whitespace-nowrap text-sm">{formatWhen(r.created_at)}</TD>
                <TD className="text-right">
                  {r.status === "liberado" ? (
                    <span className="text-xs text-(--ink-muted)">{r.released_at ? formatWhen(r.released_at) : ""}{r.released_by ? ` · ${people[r.released_by] ?? ""}` : ""}{r.release_reason ? ` · ${r.release_reason}` : ""}</span>
                  ) : canRelease ? (
                    <Button size="sm" variant="secondary" disabled={pending} onClick={() => release(r)}>Liberar</Button>
                  ) : (
                    <Badge tone="warning">Apartada</Badge>
                  )}
                </TD>
              </TR>
            );
          })}
          {!visible.length && (
            <EmptyRow colSpan={6}>
              {rows.length ? "Nada coincide con el filtro." : "No hay apartados. Aparta una placa desde su ficha en Inventario."}
            </EmptyRow>
          )}
        </tbody>
      </Table>
    </div>
  );
}
