"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Badge, Button, Combobox, Dialog, EmptyRow, Field, Input, SearchInput, SegmentedControl, SelectionBar, Table, TD, TH, THead, TR, Textarea, cn, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { formatQty } from "@/lib/erp/inventory";
import { cancelRequisition, createRequisition } from "../actions";
import { REQ_SELECT, REQ_STATUS_LABEL, REQ_STATUS_TONE, fmtDate, reqPending, supplierName, type ReqRow, type ReqStatus } from "../shared";
import type { ProductOpt, SupplierOpt } from "../ordenes/editor-data";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type Tab = "por_comprar" | "en_oc" | "cerradas" | "todas";
const inTab = (t: Tab, s: ReqStatus) => (t === "todas" ? true : t === "cerradas" ? s === "cerrada" || s === "cancelada" : s === t);

/** Requisiciones con su avance y selección para armar una OC. Tiempo real fila por fila. */
export function ReqsView({ initialRows, people, canCreate, canBuy, products, suppliers }: {
  initialRows: ReqRow[]; people: Record<string, string>; canCreate: boolean; canBuy: boolean; products: ProductOpt[]; suppliers: SupplierOpt[];
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState(initialRows);
  const [tab, setTab] = useState<Tab>("por_comprar");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<{ kind: "new" } | { kind: "cancel"; row: ReqRow } | null>(null);

  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    async ({ table, record }) => {
      if (table !== "purchase_requisitions" || !record?.id) return;
      const { data } = await realtimeClient().from("purchase_requisitions").select(REQ_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return;
      const row = data as unknown as ReqRow;
      setRows((list) => (list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [row, ...list]));
      if (row.status !== "por_comprar") setSel((s) => (s.has(row.id) ? new Set([...s].filter((x) => x !== row.id)) : s));
      setFlash((s) => new Set([...s, row.id]));
      setTimeout(() => setFlash((s) => new Set([...s].filter((x) => x !== row.id))), 1600);
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("purchase_requisitions").select(REQ_SELECT).order("created_at", { ascending: false }).limit(2000);
        if (data) setRows(data as unknown as ReqRow[]);
      },
    },
  );

  const counts = useMemo(() => {
    const c = { por_comprar: 0, en_oc: 0, cerradas: 0, todas: rows.length };
    for (const r of rows) if (r.status === "por_comprar") c.por_comprar++; else if (r.status === "en_oc") c.en_oc++; else c.cerradas++;
    return c;
  }, [rows]);
  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => inTab(tab, r.status) && (!t || [r.folio, r.description, r.products?.sku, r.sales_orders?.folio, r.sales_orders?.project_name, r.accounts?.legal_name, r.accounts?.trade_name].some((v) => v?.toLowerCase().includes(t))));
  }, [rows, tab, q]);
  const chosen = rows.filter((r) => sel.has(r.id));
  const chosenSuppliers = new Set(chosen.map((r) => r.supplier_id).filter(Boolean));
  const toggle = (id: string) => setSel((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
  const buyable = (r: ReqRow) => canBuy && r.status === "por_comprar";
  const allVisible = visible.filter(buyable);

  const origin = (r: ReqRow) =>
    r.source === "pedido" ? (
      <>
        {r.sales_order_id ? <Link href={`/erp/sales/pedidos/${r.sales_order_id}`} className="font-medium hover:underline">{tr("Pedido")} {r.sales_orders?.folio ?? ""}</Link> : tr("Pedido")}
        {(r.sales_orders?.project_name || r.sales_orders?.accounts) && (
          <span className="block text-xs text-(--ink-muted)">{r.sales_orders?.project_name ?? supplierName(r.sales_orders?.accounts ?? null)}</span>
        )}
      </>
    ) : (
      <>
        <span className="font-medium">{tr("Reposición")}</span>
        <span className="block text-xs text-(--ink-muted)">{r.created_by ? (people[r.created_by] ?? "—") : "—"}</span>
      </>
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<Tab>
          label={tr("Estado de la requisición")}
          value={tab}
          onChange={(v) => { setTab(v); setSel(new Set()); }}
          options={[
            { value: "por_comprar", label: tr("Por comprar"), count: counts.por_comprar },
            { value: "en_oc", label: tr("En OC"), count: counts.en_oc },
            { value: "cerradas", label: tr("Cerradas"), count: counts.cerradas },
            { value: "todas", label: tr("Todas"), count: counts.todas },
          ]}
        />
        {canCreate && <Button size="sm" onClick={() => setDialog({ kind: "new" })}>{tr("+ Requisición de reposición")}</Button>}
      </div>
      <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar por folio, material, pedido o proveedor…")} aria-label={tr("Buscar requisiciones")} />
      <Table>
        <THead>
          <tr>
            {canBuy && (
              <TH className="w-10 px-3">
                <input type="checkbox" aria-label={tr("Seleccionar todas")} className="size-4 accent-(--maya-neutral-black)" disabled={!allVisible.length}
                  checked={allVisible.length > 0 && allVisible.every((r) => sel.has(r.id))}
                  onChange={(e) => setSel(e.target.checked ? new Set(allVisible.map((r) => r.id)) : new Set())} />
              </TH>
            )}
            <TH>{tr("Folio")}</TH>
            <TH>{tr("Origen")}</TH>
            <TH>{tr("Material")}</TH>
            <TH className="text-right">{tr("Cantidad")}</TH>
            <TH>{tr("Proveedor")}</TH>
            <TH>{tr("Para")}</TH>
            <TH>{tr("OC")}</TH>
            <TH>{tr("Estado")}</TH>
            <TH className="w-10" />
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => {
            const left = reqPending(r);
            const pos = r.purchase_order_lines.flatMap((l) => (l.purchase_orders && l.purchase_orders.status !== "cancelada" ? [l.purchase_orders] : []));
            const uniquePos = [...new Map(pos.map((p) => [p.id, p])).values()];
            return (
              <TR key={r.id} className={cn(flash.has(r.id) && "maya-row-flash", sel.has(r.id) && "bg-(--surface-subtle)")}>
                {canBuy && (
                  <TD className="px-3">
                    {buyable(r) && <input type="checkbox" aria-label={tr("Seleccionar {folio}", { folio: r.folio })} className="size-4 accent-(--maya-neutral-black)" checked={sel.has(r.id)} onChange={() => toggle(r.id)} />}
                  </TD>
                )}
                <TD className="font-mono font-semibold whitespace-nowrap">{r.folio}</TD>
                <TD>{origin(r)}</TD>
                <TD>
                  <span className="font-medium">{r.products?.name ?? r.description}</span>
                  {r.products?.sku && <span className="block font-mono text-xs text-(--ink-muted)">{r.products.sku}</span>}
                  {r.notes && <span className="block text-xs text-(--ink-muted)">{r.notes}</span>}
                </TD>
                <TD className="text-right tabular-nums whitespace-nowrap">
                  {formatQty(r.qty, r.unit_code)}
                  {r.status === "por_comprar" && Number(r.qty_covered) > 0 && <span className="block text-xs text-warning">{tr("faltan {n}", { n: formatQty(left, r.unit_code) })}</span>}
                </TD>
                <TD>{r.accounts ? supplierName(r.accounts) : <span className="text-(--ink-muted)">—</span>}</TD>
                <TD className="whitespace-nowrap">{r.needed_by ? fmtDate(r.needed_by) : "—"}</TD>
                <TD className="whitespace-nowrap">
                  {uniquePos.length ? uniquePos.map((p) => <Link key={p.id} href={`/erp/purchases/ordenes/${p.id}`} className="mr-2 font-mono hover:underline">{p.folio}</Link>) : <span className="text-(--ink-muted)">—</span>}
                </TD>
                <TD>
                  <Badge tone={REQ_STATUS_TONE[r.status]}>{tl(REQ_STATUS_LABEL[r.status])}</Badge>
                  {r.cancel_reason && <span className="mt-1 block max-w-48 text-xs text-(--ink-muted)">{r.cancel_reason}</span>}
                </TD>
                <TD className="px-2">
                  {canCreate && r.status === "por_comprar" && (
                    <Button size="sm" variant="ghost" aria-label={tr("Ya no comprar {folio}", { folio: r.folio })} onClick={() => setDialog({ kind: "cancel", row: r })}>×</Button>
                  )}
                </TD>
              </TR>
            );
          })}
          {!visible.length && <EmptyRow colSpan={canBuy ? 10 : 9}>{tab === "por_comprar" ? tr("No hay nada por comprar.") : tr("Sin requisiciones aquí.")}</EmptyRow>}
        </tbody>
      </Table>

      {chosen.length > 0 && (
        <SelectionBar summary={chosen.length === 1 ? tr("1 seleccionada") : tr("{n} seleccionadas", { n: String(chosen.length) })} onClear={() => setSel(new Set())}>
          {chosenSuppliers.size > 1 && <span className="text-xs text-white/70">{tr("Tienen proveedores distintos: la OC es para uno.")}</span>}
          <Button size="sm" variant="secondary" onClick={() => router.push(`/erp/purchases/ordenes/nueva?req=${chosen.map((r) => r.id).join(",")}`)}>{tr("Crear OC con las seleccionadas")}</Button>
        </SelectionBar>
      )}

      {dialog?.kind === "new" && (
        <NewReqDialog products={products} suppliers={suppliers} pending={pending} onClose={() => setDialog(null)}
          onSave={(v) => start(async () => {
            const r = await createRequisition(v);
            if (!r.ok) return void toast.error(r.error);
            const { data } = await realtimeClient().from("purchase_requisitions").select(REQ_SELECT).eq("id", r.data!.id).maybeSingle();
            if (data) setRows((list) => (list.some((x) => x.id === r.data!.id) ? list : [data as unknown as ReqRow, ...list]));
            toast.ok(tr("Requisición creada"));
            setDialog(null);
            setTab("por_comprar");
          })} />
      )}
      {dialog?.kind === "cancel" && (
        <CancelDialog row={dialog.row} pending={pending} onClose={() => setDialog(null)}
          onSave={(t) => start(async () => {
            const r = await cancelRequisition(dialog.row.id, t);
            if (!r.ok) return void toast.error(r.error);
            toast.ok(Number(dialog.row.qty_covered) > 0 ? tr("Requisición cerrada con lo recibido") : tr("Requisición cancelada"));
            setDialog(null);
          })} />
      )}
    </div>
  );
}

function NewReqDialog({ products, suppliers, pending, onClose, onSave }: {
  products: ProductOpt[]; suppliers: SupplierOpt[]; pending: boolean; onClose: () => void; onSave: (v: Record<string, unknown>) => void;
}) {
  const tr = useTr(ERP_PURCHASES);
  const [v, setV] = useState({ product_id: null as string | null, qty: "", supplier_id: null as string | null, needed_by: "", notes: "" });
  const product = products.find((p) => p.id === v.product_id);
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Requisición de reposición")}
      description={tr("Material para tener en bodega. Compras la junta con otras en una OC.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || !v.product_id || !(Number(v.qty) > 0)} onClick={() => onSave(v)}>{tr("Crear requisición")}</Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5 sm:col-span-2">
          <p className="text-xs font-medium text-(--ink-muted)">{tr("Producto")}</p>
          <Combobox label={tr("Producto")} placeholder={tr("Busca por nombre o SKU…")} searchable value={v.product_id} onChange={(id) => setV((x) => ({ ...x, product_id: id }))}
            options={products.map((p) => ({ value: p.id, label: p.name, hint: p.sku, keywords: `${p.sku} ${p.name}` }))} />
        </div>
        <Field label={product ? tr("Cantidad ({unit})", { unit: product.unit_code }) : tr("Cantidad")} htmlFor="rq-qty">
          <Input id="rq-qty" inputMode="decimal" value={v.qty} onChange={(e) => setV((x) => ({ ...x, qty: e.target.value }))} />
        </Field>
        <Field label={tr("Se necesita para")} htmlFor="rq-date"><Input id="rq-date" type="date" value={v.needed_by} onChange={(e) => setV((x) => ({ ...x, needed_by: e.target.value }))} /></Field>
        <div className="space-y-1.5 sm:col-span-2">
          <p className="text-xs font-medium text-(--ink-muted)">{tr("Proveedor sugerido (opcional)")}</p>
          <Combobox label={tr("Proveedor sugerido (opcional)")} placeholder={tr("El del producto, si tiene")} searchable allowClear value={v.supplier_id} onChange={(id) => setV((x) => ({ ...x, supplier_id: id }))}
            options={suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.country }))} />
        </div>
        <Field label={tr("Notas para Compras")} htmlFor="rq-notes" className="sm:col-span-2"><Textarea id="rq-notes" rows={2} maxLength={1000} value={v.notes} onChange={(e) => setV((x) => ({ ...x, notes: e.target.value }))} /></Field>
      </div>
    </Dialog>
  );
}

function CancelDialog({ row, pending, onClose, onSave }: { row: ReqRow; pending: boolean; onClose: () => void; onSave: (t: string) => void }) {
  const tr = useTr(ERP_PURCHASES);
  const [t, setT] = useState("");
  const partial = Number(row.qty_covered) > 0;
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Ya no comprar {folio}", { folio: row.folio })}
      description={partial ? tr("Ya se recibió una parte: queda cerrada con lo recibido y lo que falta ya no se compra.") : tr("La requisición se cancela.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button variant="danger" disabled={pending || !t.trim()} onClick={() => onSave(t)}>{partial ? tr("Cerrar requisición") : tr("Cancelar requisición")}</Button>
        </div>
      }
    >
      <Field label={tr("Motivo")} htmlFor="rq-why"><Textarea id="rq-why" rows={3} maxLength={500} value={t} onChange={(e) => setT(e.target.value)} /></Field>
    </Dialog>
  );
}
