"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge, Button, Combobox, DataTable, Dialog, EmptyState, Field, PageHeader, PagerFooter, Textarea, ViewTabs, cn, useListView, usePager, useToast, type DataColumn, type ListView } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { formatDate } from "@/lib/crm/config";
import { startCount } from "./actions";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";

export type CountRow = {
  id: string; folio: string; warehouse_id: string; product_id: string | null; status: "abierto" | "cerrado" | "cancelado"; notes: string | null;
  expected_units: number; started_at: string; started_by: string | null; closed_at: string | null; closed_by: string | null;
  warehouses: { code: string; name: string } | null; products: { sku: string; name: string } | null; inventory_count_scans: { count: number }[];
};
type Opt = { value: string; label: string };
export const COUNT_STATUS: Record<CountRow["status"], { label: string; tone: "info" | "ok" | "neutral" }> = {
  abierto: { label: "Abierto", tone: "info" },
  cerrado: { label: "Cerrado", tone: "ok" },
  cancelado: { label: "Cancelado", tone: "neutral" },
};

type Scope = "abiertos" | "cerrados" | "todos";

/**
 * Conteo físico (Physical Count de SPS) con el molde «Lista» (ADR-110): pestañas Abiertos, Cerrados y Todos; cada
 * conteo con qué se cuenta, avance de placas escaneadas, quién lo abrió y su estado. Abrir uno lleva a escanear.
 */
export function CountsView({ counts, warehouses, products, people, canCount }: { counts: CountRow[]; warehouses: Opt[]; products: Opt[]; people: Record<string, string>; canCount: boolean }) {
  const tr = useTr(ERP_INVENTORY);
  const tl = useTrLoose(ERP_INVENTORY);
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [wh, setWh] = useState<string | null>(warehouses[0]?.value ?? null);
  const [product, setProduct] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [pending, start] = useTransition();
  const views: ListView<Scope, CountRow>[] = [
    { value: "abiertos", label: tr("Abiertos"), test: (c) => c.status === "abierto" },
    { value: "cerrados", label: tr("Cerrados"), test: (c) => c.status !== "abierto" },
    { value: "todos", label: tr("Todos") },
  ];
  const { view, setView, counts: n, inView } = useListView(views, counts.some((c) => c.status === "abierto") ? "abiertos" : "todos", counts);
  const visible = counts.filter(inView);
  const { top, shown, footer } = usePager(visible, view);

  const submit = () =>
    start(async () => {
      if (!wh) {
        toast.error(tr("Elige la bodega."));
        return;
      }
      const r = await startCount(wh, product, notes);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.ok(tr("Conteo abierto"));
      router.push(`/erp/inventory/conteo/${r.data!.id}`);
    });

  const columns: DataColumn<CountRow>[] = [
    {
      key: "conteo",
      header: tr("Conteo"),
      card: "title",
      className: "w-40",
      cell: (c) => (
        <span className="block">
          <span className="block font-mono text-xs font-semibold text-(--ink)">{c.folio}</span>
          <span className="block text-xs text-(--ink-muted) max-md:hidden">{formatDate(c.started_at)}</span>
        </span>
      ),
    },
    {
      key: "que",
      header: tr("Qué se cuenta"),
      card: "sub",
      className: "min-w-52",
      cell: (c) => (
        <span className="block min-w-0">
          <span className="block truncate">{c.products ? c.products.name : tr("Toda la bodega")} · {c.warehouses?.code ?? "—"}</span>
          <span className="block truncate text-xs text-(--ink-muted)">{[c.started_by && people[c.started_by], c.notes].filter(Boolean).join(" · ") || "—"}</span>
        </span>
      ),
    },
    {
      key: "avance",
      header: tr("Avance"),
      card: "meta",
      className: "w-64",
      cell: (c) => {
        const scanned = c.inventory_count_scans?.[0]?.count ?? 0;
        const pct = c.expected_units > 0 ? Math.min(100, Math.round((scanned / c.expected_units) * 100)) : 0;
        const left = Math.max(0, c.expected_units - scanned);
        return (
          <span className="block w-full max-w-56">
            <span className="block h-1.5 overflow-hidden rounded-full bg-(--surface-subtle)" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={tr("Avance del conteo {folio}", { folio: c.folio })}>
              <span className={cn("block h-full rounded-full", c.status === "cerrado" ? "bg-ok" : "bg-(--ink)")} style={{ width: `${pct}%` }} />
            </span>
            <span className="mt-1 block text-xs text-(--ink-muted) tabular-nums">
              {tr("{scanned} de {total} escaneadas", { scanned, total: c.expected_units })}
              {c.status === "abierto" ? ` · ${left ? tr("faltan {left}", { left }) : tr("listo para cerrar")}` : c.closed_at ? ` · ${tr("cerrado el {date}", { date: formatDate(c.closed_at) })}` : ""}
            </span>
          </span>
        );
      },
    },
    { key: "estado", header: tr("Estado"), card: "status", cell: (c) => <Badge tone={COUNT_STATUS[c.status].tone}>{tl(COUNT_STATUS[c.status].label)}</Badge> },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Conteo físico")}
        count={n[view]}
        lead={tr("Una vez al mes se escanea cada placa. Lo que falte se propone como ajuste para que Gerencia lo apruebe; nada se descuenta solo.")}
        actions={canCount ? <Button onClick={() => setOpen(true)}><Icon name="plus" className="size-4" />{tr("Nuevo conteo")}</Button> : undefined}
      />
      {counts.length > 0 && <ViewTabs views={views} value={view} onChange={setView} counts={n} label={tr("Conteos")} />}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(c) => c.id}
        href={(c) => `/erp/inventory/conteo/${c.id}`}
        empty={
          counts.length ? (
            <EmptyState compact title={view === "abiertos" ? tr("No hay conteos abiertos.") : tr("No hay conteos aquí.")} />
          ) : (
            <EmptyState
              title={tr("Empieza el conteo del mes")}
              description={tr("Abre un conteo, escanea cada placa con el lector y ciérralo. Lo que falte se propone como ajuste para que Gerencia lo apruebe.")}
              action={canCount ? <Button size="sm" onClick={() => setOpen(true)}>{tr("Nuevo conteo")}</Button> : undefined}
            />
          )
        }
        footer={<PagerFooter {...footer} />}
      />

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={tr("Nuevo conteo físico")}
        description={tr("Se toma la foto de lo que el sistema dice que hay en este momento. Lo que se mueva durante el conteo puede salir como diferencia.")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>{tr("Cancelar")}</Button>
            <Button onClick={submit} disabled={pending}>{pending ? "Abriendo…" : "Abrir conteo"}</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <p className="mb-1.5 text-sm font-medium text-(--ink)">{tr("Bodega")}</p>
            <Combobox label={tr("Bodega")} value={wh} onChange={setWh} options={warehouses} />
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium text-(--ink)">{tr("Producto (opcional)")}</p>
            <Combobox label={tr("Producto")} value={product} onChange={setProduct} options={products} allowClear searchable placeholder={tr("Toda la bodega")} />
          </div>
          <Field label={tr("Notas")} htmlFor="c-notes">
            <Textarea id="c-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={tr("Ej. conteo de cierre de noviembre")} />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
