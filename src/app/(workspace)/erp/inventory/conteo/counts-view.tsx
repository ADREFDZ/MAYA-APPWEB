"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge, Button, Combobox, Dialog, EmptyRow, Field, Table, TD, TH, THead, TR, Textarea, useToast } from "@/components/ui";
import { formatDate } from "@/lib/crm/config";
import { startCount } from "./actions";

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
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [wh, setWh] = useState<string | null>(warehouses[0]?.value ?? null);
  const [product, setProduct] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [pending, start] = useTransition();

  const submit = () =>
    start(async () => {
      if (!wh) {
        toast.error("Elige la bodega.");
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
      {canCount && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setOpen(true)}>+ Nuevo conteo</Button>
        </div>
      )}
      <Table>
        <THead>
          <tr><TH>Folio</TH><TH>Bodega</TH><TH>Alcance</TH><TH>Abierto</TH><TH>Por</TH><TH className="text-right">Esperadas</TH><TH className="text-right">Escaneadas</TH><TH>Estado</TH><TH>Cerrado</TH></tr>
        </THead>
        <tbody>
          {counts.map((c) => (
            <TR key={c.id} className="cursor-pointer" onClick={() => router.push(`/erp/inventory/conteo/${c.id}`)}>
              <TD className="font-mono text-xs font-semibold"><Link href={`/erp/inventory/conteo/${c.id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{c.folio}</Link></TD>
              <TD className="text-sm">{c.warehouses?.code ?? "—"}</TD>
              <TD className="text-sm">{c.products ? c.products.name : "Toda la bodega"}</TD>
              <TD className="text-sm">{formatDate(c.started_at)}</TD>
              <TD className="text-sm">{(c.started_by && people[c.started_by]) || "—"}</TD>
              <TD className="text-right tabular-nums">{c.expected_units}</TD>
              <TD className="text-right tabular-nums">{c.inventory_count_scans?.[0]?.count ?? 0}</TD>
              <TD><Badge tone={COUNT_STATUS[c.status].tone}>{COUNT_STATUS[c.status].label}</Badge></TD>
              <TD className="text-sm">{c.closed_at ? formatDate(c.closed_at) : "—"}</TD>
            </TR>
          ))}
          {!counts.length && <EmptyRow colSpan={9}>Aún no hay conteos. El conteo físico es mensual: abre uno y escanea las placas con el lector.</EmptyRow>}
        </tbody>
      </Table>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Nuevo conteo físico"
        description="Se toma la foto de lo que el sistema dice que hay en este momento. Lo que se mueva durante el conteo puede salir como diferencia."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button onClick={submit} disabled={pending}>{pending ? "Abriendo…" : "Abrir conteo"}</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <p className="mb-1.5 text-sm font-medium text-(--ink)">Bodega</p>
            <Combobox label="Bodega" value={wh} onChange={setWh} options={warehouses} />
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium text-(--ink)">Producto (opcional)</p>
            <Combobox label="Producto" value={product} onChange={setProduct} options={products} allowClear searchable placeholder="Toda la bodega" />
          </div>
          <Field label="Notas" htmlFor="c-notes">
            <Textarea id="c-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ej. conteo de cierre de noviembre" />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
