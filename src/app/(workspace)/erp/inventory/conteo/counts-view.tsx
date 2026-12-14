"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge, Button, Combobox, Dialog, EmptyState, Field, SegmentedControl, Textarea, cn, useToast } from "@/components/ui";
import { formatDate } from "@/lib/crm/config";
import { startCount } from "./actions";
import { useTr } from "@/lib/i18n/client";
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

export function CountsView({ counts, warehouses, products, people, canCount }: { counts: CountRow[]; warehouses: Opt[]; products: Opt[]; people: Record<string, string>; canCount: boolean }) {
  const tr = useTr(ERP_INVENTORY);
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [wh, setWh] = useState<string | null>(warehouses[0]?.value ?? null);
  const [product, setProduct] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [pending, start] = useTransition();
  const [scope, setScope] = useState<"abiertos" | "todos">(counts.some((c) => c.status === "abierto") ? "abiertos" : "todos");
  const shown = counts.filter((c) => scope === "todos" || c.status === "abierto");
  const openCount = counts.filter((c) => c.status === "abierto").length;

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
      toast.ok("Conteo abierto");
      router.push(`/erp/inventory/conteo/${r.data!.id}`);
    });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {counts.length > 0 ? (
          <SegmentedControl
            label={tr("Conteos")}
            size="sm"
            value={scope}
            onChange={setScope}
            options={[
              { value: "abiertos" as const, label: `Abiertos ${openCount}` },
              { value: "todos" as const, label: "Todos" },
            ]}
          />
        ) : <span />}
        {canCount && <Button size="sm" onClick={() => setOpen(true)}>{tr("+ Nuevo conteo")}</Button>}
      </div>

      {/* Cada conteo es una sesión, como en SPS: avance de escaneo y botón para continuar. */}
      {shown.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((c) => {
            const scanned = c.inventory_count_scans?.[0]?.count ?? 0;
            const pct = c.expected_units > 0 ? Math.min(100, Math.round((scanned / c.expected_units) * 100)) : 0;
            const left = Math.max(0, c.expected_units - scanned);
            const isOpen = c.status === "abierto";
            return (
              <article key={c.id} className="flex flex-col rounded-(--radius-card) border border-(--border-card) bg-(--surface) p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/erp/inventory/conteo/${c.id}`} className="font-mono text-sm font-medium text-(--ink) hover:underline">{c.folio}</Link>
                    <p className="truncate text-sm text-(--ink)">{c.products ? c.products.name : tr("Toda la bodega")} · {c.warehouses?.code ?? "—"}</p>
                    {c.notes && <p className="truncate text-xs text-(--ink-muted)">{c.notes}</p>}
                  </div>
                  <Badge tone={COUNT_STATUS[c.status].tone} className="shrink-0">{COUNT_STATUS[c.status].label}</Badge>
                </div>
                <div className="mt-4">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-(--ink-muted)">{tr("Escaneadas")}</span>
                    <span className="tabular-nums text-(--ink)"><span className="text-base font-medium">{scanned}</span> de {c.expected_units}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-(--surface-subtle)" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={tr("Avance del conteo {folio}", { folio: c.folio })}>
                    <div className={cn("h-full rounded-full transition-[width]", c.status === "cerrado" ? "bg-ok" : "bg-(--ink)")} style={{ width: `${pct}%` }} />
                  </div>
                  <p className="mt-1 text-[11px] text-(--ink-muted)">
                    {isOpen ? (left ? tr("Faltan {left} por escanear", { left }) : tr("Todas escaneadas: ya se puede cerrar")) : c.closed_at ? tr("Cerrado el {date}{closed_by}", { date: formatDate(c.closed_at), closed_by: c.closed_by && people[c.closed_by] ? tr(" por {name}", { name: people[c.closed_by] }) : "" }) : "—"}
                  </p>
                </div>
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-(--border-card) pt-3 text-xs text-(--ink-muted)">
                  <span>Abierto el {formatDate(c.started_at)}{c.started_by && people[c.started_by] ? ` · ${people[c.started_by]}` : ""}</span>
                  <Button size="sm" variant={isOpen ? "primary" : "secondary"} onClick={() => router.push(`/erp/inventory/conteo/${c.id}`)}>{isOpen ? "Continuar" : tr("Ver")}</Button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="rounded-(--radius-card) border border-(--border-card) bg-(--surface)">
          <EmptyState
            title={counts.length ? "No hay conteos abiertos" : tr("Empieza el conteo del mes")}
            description={tr("El conteo físico es mensual: abre un conteo, escanea cada placa con el lector y ciérralo. Lo que falte se propone como ajuste para que Gerencia lo apruebe.")}
            action={canCount ? <Button size="sm" onClick={() => setOpen(true)}>{tr("+ Nuevo conteo")}</Button> : undefined}
          />
        </div>
      )}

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
