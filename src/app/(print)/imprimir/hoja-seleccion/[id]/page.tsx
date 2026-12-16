import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { formatDims, formatQty } from "@/lib/erp/inventory";
import { SELECTION_FIELDS, type SelectionSheet } from "@/app/(workspace)/erp/sales/selection-shared";
import { PrintSheet, PrintTable } from "../../doc";

export const metadata = { title: "Hoja de selección" };
const fmt = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" }).format(new Date(d));
const STATUS = { pendiente: "Por firmar", enviada: "Enlace enviado", firmada: "Firmada", reemplazada: "Reemplazada" } as const;

/** Hoja de selección para imprimir o guardar en PDF: placas (sin precios), texto aceptado y firma del cliente. */
export default async function PrintSelection({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  await getCurrentUser();
  const supabase = await createClient();
  const { data } = await supabase.from("sales_selection_sheets").select(`${SELECTION_FIELDS}, order_id`).eq("id", id).maybeSingle();
  if (!data) notFound();
  const s = data as unknown as SelectionSheet & { order_id: string };
  const [{ data: order }, { data: sig }] = await Promise.all([
    supabase.from("sales_orders").select("folio, project_name, accounts(trade_name, legal_name, customer_number)").eq("id", s.order_id).maybeSingle(),
    s.status === "firmada" ? supabase.from("sales_selection_signatures").select("png").eq("sheet_id", id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const o = order as unknown as { folio: string; project_name: string | null; accounts: { trade_name: string | null; legal_name: string; customer_number: string | null } | null } | null;
  const png = (sig as { png: string } | null)?.png ?? null;
  const unit = s.units[0]?.unit_code ?? "M2";

  return (
    <PrintSheet
      title="Hoja de selección"
      folio={s.folio}
      meta={[
        ["Cliente", o?.accounts ? `${o.accounts.trade_name || o.accounts.legal_name}${o.accounts.customer_number ? ` (${o.accounts.customer_number})` : ""}` : ""],
        ["Pedido", o?.folio ?? ""],
        ["Obra", o?.project_name ?? ""],
        ["Preparada", fmt(s.created_at)],
        ["Estado", STATUS[s.status]],
      ]}
    >
      <PrintTable
        head={["Material", "Serie", "Bloque", "Bundle", "Medidas", "Cantidad"]}
        right={[4, 5]}
        rows={s.units.map((u) => [u.product ?? "", u.serial, u.block ?? "", u.bundle ?? "", formatDims(u.length_cm, u.width_cm), formatQty(u.qty, u.unit_code)])}
      />
      <p className="mt-2 text-right font-semibold">{s.units.length} placas · {formatQty(s.total_qty, unit)}</p>
      <p className="mt-6 rounded-lg border border-(--border-card) p-3">{s.terms_text}</p>
      <div className="mt-8 grid grid-cols-2 gap-8">
        <div className="text-center">
          {png ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={png} alt="Firma del cliente" className="mx-auto h-24 object-contain" />
          ) : <div className="h-24" />}
          <div className="border-t border-(--ink) pt-1 text-[11px]">{s.signed_name ? `Firma: ${s.signed_name}` : "Nombre y firma del cliente"}</div>
        </div>
        <div className="space-y-1 self-end text-[10px] text-(--ink-muted)">
          {s.signed_at && <p>Firmada el {fmt(s.signed_at)} · {s.signed_via === "enlace" ? "desde el enlace enviado al cliente" : "en persona"}</p>}
          <p className="break-all">Huella del documento (SHA-256): <span className="font-mono">{s.doc_hash}</span></p>
        </div>
      </div>
    </PrintSheet>
  );
}
