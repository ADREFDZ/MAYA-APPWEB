"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import {
  Badge,
  Button,
  Combobox,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  FilterSelect,
  Input,
  MenuItem,
  MoreMenu,
  PageHeader,
  PagerFooter,
  SearchInput,
  SelectionBar,
  Textarea,
  ViewTabs,
  cn,
  useListView,
  usePager,
  useToast,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { formatQty } from "@/lib/erp/inventory";
import { cancelRequisition, createRequisition } from "../actions";
import { REQ_SELECT, REQ_STATUS_LABEL, REQ_STATUS_TONE, fmtDate, reqPending, supplierName, type ReqRow } from "../shared";
import type { ProductOpt, SupplierOpt } from "../ordenes/editor-data";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type View = "por_comprar" | "en_oc" | "cerradas" | "todas";

/**
 * Requisiciones con el molde «Lista» (ADR-108): pestañas por estado, buscador, filtros de origen y proveedor,
 * casillas para crear una OC con las seleccionadas y «⋯» por renglón para dejar de comprar. 50 por página; tarjetas
 * en celular. Tiempo real fila por fila.
 */
export function ReqsView({ initialRows, people, canCreate, canBuy, products, suppliers, loadError }: {
  initialRows: ReqRow[]; people: Record<string, string>; canCreate: boolean; canBuy: boolean; products: ProductOpt[]; suppliers: SupplierOpt[]; loadError?: boolean;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState(initialRows);
  const [q, setQ] = useState("");
  const [origin, setOrigin] = useState("");
  const [supplier, setSupplier] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [flash, setFlash] = useState<string | null>(null);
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
      setFlash(row.id);
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("purchase_requisitions").select(REQ_SELECT).order("created_at", { ascending: false }).limit(2000);
        if (data) setRows(data as unknown as ReqRow[]);
      },
    },
  );

  const views: ListView<View, ReqRow>[] = [
    { value: "por_comprar", label: tr("Por comprar"), test: (r) => r.status === "por_comprar" },
    { value: "en_oc", label: tr("En OC"), params: { estado: "en_oc" }, test: (r) => r.status === "en_oc" },
    { value: "cerradas", label: tr("Cerradas"), params: { estado: "cerradas" }, test: (r) => r.status === "cerrada" || r.status === "cancelada" },
    { value: "todas", label: tr("Todas"), params: { estado: "todas" } },
  ];
  const { view, setView: setViewRaw, counts, inView } = useListView(views, "por_comprar", rows);
  const setView = (v: View) => { setViewRaw(v); setSel(new Set()); };

  const originText = (r: ReqRow) => (r.source === "pedido" ? tr("Pedido") : tr("Reposición"));
  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (origin && originText(r) !== origin) return false;
      if (supplier && (r.accounts ? supplierName(r.accounts) : "") !== supplier) return false;
      return !t || [r.folio, r.description, r.products?.sku, r.products?.name, r.sales_orders?.folio, r.sales_orders?.project_name, r.accounts?.legal_name, r.accounts?.trade_name].some((v) => v?.toLowerCase().includes(t));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- originText solo traduce
  }, [rows, q, inView, origin, supplier]);
  const { top, shown, footer } = usePager(visible, `${q}|${origin}|${supplier}|${view}`);

  const facet = (get: (r: ReqRow) => string | null | undefined): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(q.trim() || origin || supplier);
  const clearAll = () => { setQ(""); setOrigin(""); setSupplier(""); };

  const chosen = rows.filter((r) => sel.has(r.id));
  const chosenSuppliers = new Set(chosen.map((r) => r.supplier_id).filter(Boolean));
  const buyable = (r: ReqRow) => canBuy && r.status === "por_comprar";

  const columns: DataColumn<ReqRow>[] = [
    {
      key: "folio",
      header: tr("Requisición"),
      card: "title",
      className: "w-44",
      cell: (r) => (
        <span className="block">
          <span className="block font-mono text-xs font-semibold text-(--ink)">{r.folio}</span>
          <span className="block text-xs text-(--ink-muted) max-md:hidden">
            {r.source === "pedido"
              ? [r.sales_orders?.folio ? tr("Pedido {folio}", { folio: r.sales_orders.folio }) : tr("Pedido"), r.sales_orders?.project_name ?? (r.sales_orders?.accounts ? supplierName(r.sales_orders.accounts) : null)].filter(Boolean).join(" · ")
              : [tr("Reposición"), r.created_by ? people[r.created_by] : null].filter(Boolean).join(" · ")}
          </span>
        </span>
      ),
    },
    {
      key: "material",
      header: tr("Material"),
      card: "sub",
      className: "min-w-56",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium">{r.products?.name ?? r.description}</span>
          <span className="block truncate text-xs text-(--ink-muted)">{[r.products?.sku, r.notes].filter(Boolean).join(" · ")}</span>
        </span>
      ),
    },
    {
      key: "cantidad",
      header: tr("Cantidad"),
      align: "right",
      card: "amount",
      className: "whitespace-nowrap",
      cell: (r) => (
        <span className="block">
          {formatQty(r.qty, r.unit_code)}
          {r.status === "por_comprar" && Number(r.qty_covered) > 0 && <span className="block text-xs font-normal text-warning">{tr("faltan {n}", { n: formatQty(reqPending(r), r.unit_code) })}</span>}
        </span>
      ),
    },
    {
      key: "proveedor",
      header: tr("Proveedor"),
      card: "meta",
      cell: (r) => (
        <span className="block text-table">
          {r.accounts ? supplierName(r.accounts) : <span className="text-(--ink-muted)">{tr("Sin proveedor")}</span>}
          {r.needed_by && <span className="block text-xs text-(--ink-muted)">{tr("para el {date}", { date: fmtDate(r.needed_by) })}</span>}
        </span>
      ),
    },
    {
      key: "estado",
      header: tr("Estado"),
      card: "status",
      cell: (r) => {
        const pos = [...new Map(r.purchase_order_lines.flatMap((l) => (l.purchase_orders && l.purchase_orders.status !== "cancelada" ? [[l.purchase_orders.id, l.purchase_orders] as const] : []))).values()];
        return (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge tone={REQ_STATUS_TONE[r.status]}>{tl(REQ_STATUS_LABEL[r.status])}</Badge>
            {pos.map((p) => <Link key={p.id} href={`/erp/purchases/ordenes/${p.id}`} className="font-mono text-xs hover:underline">{tr("OC {folio}", { folio: p.folio })}</Link>)}
            {r.cancel_reason && <span className="block w-full max-w-56 text-xs text-(--ink-muted)">{r.cancel_reason}</span>}
          </span>
        );
      },
    },
    ...(canCreate
      ? [{
          key: "acciones",
          header: <span className="sr-only">{tr("Acciones")}</span>,
          align: "right" as const,
          className: "w-12",
          card: "meta" as const,
          cell: (r: ReqRow) =>
            r.status === "por_comprar" ? (
              <MoreMenu quiet label={tr("Acciones de {folio}", { folio: r.folio })}>
                {(close) => <MenuItem onClick={() => { close(); setDialog({ kind: "cancel", row: r }); }}>{tr("Ya no comprar")}</MenuItem>}
              </MoreMenu>
            ) : null,
        }]
      : []),
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Requisiciones")}
        count={counts[view]}
        lead={tr("Lo que hay que comprar. Las de pedidos se crean solas al confirmar material sobre pedido; Compras junta varias en una OC.")}
        actions={canCreate ? <Button onClick={() => setDialog({ kind: "new" })}><Icon name="plus" className="size-4" />{tr("Requisición de reposición")}</Button> : undefined}
      />
      {loadError && <EmptyState compact title={tr("No se pudieron cargar las requisiciones.")} />}
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Estado de la requisición")} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Folio, material, pedido o proveedor…")} aria-label={tr("Buscar requisiciones")} />
          </div>
          <FilterSelect label={tr("Origen")} value={origin} options={facet(originText)} onChange={setOrigin} />
          <FilterSelect label={tr("Proveedor")} value={supplier} options={facet((r) => (r.accounts ? supplierName(r.accounts) : null))} onChange={setSupplier} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        rowClassName={(r) => cn(flash === r.id && "maya-row-flash", r.status === "cancelada" && "opacity-60")}
        select={canBuy && view !== "cerradas" ? { selected: sel, onChange: setSel, can: buyable, label: (r) => tr("Seleccionar {folio}", { folio: r.folio }), allLabel: tr("Seleccionar todas") } : undefined}
        empty={
          rows.length ? (
            anyFilter ? (
              <EmptyState variant="search" compact title={tr("Ninguna requisición coincide con la búsqueda.")} action={<Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>} />
            ) : (
              <EmptyState compact title={view === "por_comprar" ? tr("No hay nada por comprar.") : tr("Sin requisiciones aquí.")} />
            )
          ) : (
            <EmptyState title={tr("Aún no hay requisiciones.")} description={tr("Se crean solas al confirmar un pedido con material sobre pedido.")} />
          )
        }
        footer={<PagerFooter {...footer} />}
      />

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
            setView("por_comprar");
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
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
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
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button variant="danger" disabled={pending || !t.trim()} onClick={() => onSave(t)}>{partial ? tr("Cerrar requisición") : tr("Cancelar requisición")}</Button>
        </div>
      }
    >
      <Field label={tr("Motivo")} htmlFor="rq-why"><Textarea id="rq-why" rows={3} maxLength={500} value={t} onChange={(e) => setT(e.target.value)} /></Field>
    </Dialog>
  );
}
