import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { CONDITION_LABEL, formatDims, formatQty, type ConditionStatus } from "@/lib/erp/inventory";
import {
  PURCHASING_PERMS,
  SHIPMENT_METHOD_LABEL,
  SIPL_LINE_SELECT,
  SIPL_SELECT,
  SIPL_SLAB_SELECT,
  SIPL_STATUS_LABEL,
  fmtDate,
  supplierName,
  type SiplLine,
  type SiplRow,
  type SiplSlab,
} from "@/app/(workspace)/erp/purchases/shared";
import { DEFAULT_RULES, sampleIds } from "@/lib/erp/receiving";
import { PrintSheet, PrintTable } from "../../doc";

export const metadata = { title: "Hoja de recepción" };

/** Hoja de recepción de un contenedor (SIPL): sin costos. Almacén cuenta y mide; COMEX firma de recibido. */
export default async function PrintRecepcion({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  if (![...PURCHASING_PERMS, "erp.inventory.read"].some((x) => user.permissions.has(x))) redirect("/");
  const supabase = await createClient();
  const [sipl, lines, rules] = await Promise.all([
    supabase.from("supplier_invoices").select(SIPL_SELECT).eq("id", id).maybeSingle(),
    supabase.from("supplier_invoice_lines").select(SIPL_LINE_SELECT).eq("sipl_id", id).order("position"),
    supabase.from("inventory_settings").select("sample_per_block").maybeSingle(),
  ]);
  if (!sipl.data) notFound();
  const s = sipl.data as unknown as SiplRow;
  const list = (lines.data ?? []) as unknown as SiplLine[];
  const { data: slabData } = list.length
    ? await supabase.from("stock_units").select(SIPL_SLAB_SELECT).in("supplier_invoice_line_id", list.map((l) => l.id))
    : { data: [] };
  const slabs = ((slabData ?? []) as unknown as SiplSlab[]).sort((a, b) => a.serial.localeCompare(b.serial, "es", { numeric: true }));
  const lineOf = new Map(list.map((l) => [l.id, l]));
  const m = (u: SiplSlab, stage: "packing_list" | "recibida") => u.stock_unit_measures.find((x) => x.stage === stage);
  const received = s.status === "recibida";
  // Las mismas placas sugeridas que en «Recibir contenedor» (Configuración → Reglas de recepción).
  const perBlock = (rules.data as { sample_per_block: number } | null)?.sample_per_block ?? DEFAULT_RULES.sample_per_block;
  const sample = received ? new Set<string>() : sampleIds(slabs.filter((u) => u.logistics_status === "en_transito"), perBlock);

  return (
    <PrintSheet
      title="Hoja de recepción"
      folio={`SIPL ${s.folio}`}
      meta={[
        ["Proveedor", supplierName(s.accounts)],
        ["OC", s.purchase_orders?.folio ?? ""],
        ["Factura del proveedor", s.invoice_number ?? ""],
        ["Contenedor", s.container_number ?? ""],
        ["Embarque", [s.shipment_method ? SHIPMENT_METHOD_LABEL[s.shipment_method] ?? s.shipment_method : "", s.shipment_terms ?? ""].filter(Boolean).join(" · ")],
        ["ETA", s.eta ? fmtDate(s.eta) : ""],
        ["Bodega", s.warehouses ? `${s.warehouses.code} · ${s.warehouses.name}` : ""],
        ["Estado", SIPL_STATUS_LABEL[s.status]],
        ["Recibida el", s.received_on ? fmtDate(s.received_on) : ""],
      ]}
    >
      <PrintTable
        head={["Serie", "Código", "Producto", "Bloque", "Bundle", "Packing list", received ? "Recibida" : "Medida real", "Condición", "✓"]}
        rows={slabs.map((u) => {
          const pl = m(u, "packing_list");
          const rc = m(u, "recibida");
          const line = lineOf.get(u.supplier_invoice_line_id);
          const unit = line?.unit_code ?? "M2";
          return [
            sample.has(u.id) ? `${u.serial} ● medir` : u.serial,
            u.barcode ?? "",
            line?.products?.name ?? line?.description ?? "",
            u.block ?? "",
            u.bundle ?? "",
            pl ? `${pl.length_cm && pl.width_cm ? formatDims(pl.length_cm, pl.width_cm) + " = " : ""}${pl.qty != null ? formatQty(pl.qty, unit) : ""}` : "",
            received && rc ? `${rc.length_cm && rc.width_cm ? formatDims(rc.length_cm, rc.width_cm) + " = " : ""}${rc.qty != null ? formatQty(rc.qty, unit) : ""}` : "______________",
            received ? CONDITION_LABEL[u.condition_status as ConditionStatus] ?? u.condition_status : "",
            "☐",
          ];
        })}
      />
      <p className="mt-2 flex justify-between gap-4">
        <span className="text-[11px] text-(--ink-muted)">{sample.size ? `● medir: ${perBlock} por bloque, repartidas a lo largo del bloque.` : ""}</span>
        <span className="font-semibold">{slabs.length} placas</span>
      </p>
      <div className="mt-6 space-y-1 text-[11px]">
        <p className="font-semibold">Faltantes, daños u observaciones:</p>
        <div className="h-16 border border-(--border-card)" />
      </div>
      {/* Firmas: Almacén recibe y COMEX firma de recibido. */}
      <div className="mt-14 grid grid-cols-2 gap-10 text-center text-[11px]">
        <div>
          <div className="border-t border-(--ink) pt-1">Recibió (Almacén MAYA)</div>
          <p className="mt-3 text-left text-[10px] text-(--ink-muted)">Fecha: ____________________</p>
        </div>
        <div>
          <div className="border-t border-(--ink) pt-1">Recibido COMEX (nombre y firma)</div>
          <p className="mt-3 text-left text-[10px] text-(--ink-muted)">Fecha: ____________________</p>
        </div>
      </div>
    </PrintSheet>
  );
}
