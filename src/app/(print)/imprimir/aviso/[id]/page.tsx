import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { formatDims, formatQty } from "@/lib/erp/inventory";
import { NOTICE_FIELDS, type ReadyNotice } from "@/app/(workspace)/erp/sales/notice-shared";
import { PrintSheet, PrintTable } from "../../doc";

export const metadata = { title: "Aviso de material disponible" };
const fmt = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" }).format(new Date(d.length === 10 ? `${d}T12:00:00` : d));
const fmtTime = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" }).format(new Date(d));
const STATUS = { pendiente: "Por enviar", enviada: "Enviado · sin firmar", firmada: "Cliente enterado", reemplazada: "Reemplazado" } as const;

/** Aviso de material disponible para imprimir o guardar en PDF: placas (sin precios), política, fechas y firma. */
export default async function PrintNotice({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  await getCurrentUser();
  const supabase = await createClient();
  const { data } = await supabase.from("sales_ready_notices").select(`${NOTICE_FIELDS}, order_id`).eq("id", id).maybeSingle();
  if (!data) notFound();
  const n = data as unknown as ReadyNotice & { order_id: string };
  const [{ data: order }, { data: sig }] = await Promise.all([
    supabase.from("sales_orders").select("folio, project_name, accounts(trade_name, legal_name, customer_number)").eq("id", n.order_id).maybeSingle(),
    n.status === "firmada" ? supabase.from("sales_ready_notice_signatures").select("png").eq("notice_id", id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const o = order as unknown as { folio: string; project_name: string | null; accounts: { trade_name: string | null; legal_name: string; customer_number: string | null } | null } | null;
  const png = (sig as { png: string } | null)?.png ?? null;
  const unit = n.units[0]?.unit_code ?? "M2";
  return (
    <PrintSheet
      title="Material disponible"
      folio={n.folio}
      meta={[
        ["Cliente", o?.accounts ? `${o.accounts.trade_name || o.accounts.legal_name}${o.accounts.customer_number ? ` (${o.accounts.customer_number})` : ""}` : ""],
        ["Pedido", o?.folio ?? ""],
        ["Obra", o?.project_name ?? ""],
        ["Disponible desde", n.ready_since ? fmt(n.ready_since) : "—"],
        ["Sin costo hasta", n.free_until ? fmt(n.free_until) : "—"],
        ["Estado", STATUS[n.status]],
      ]}
    >
      <PrintTable
        head={["Material", "Serie", "Bloque", "Bundle", "Medidas", "Cantidad"]}
        right={[4, 5]}
        rows={n.units.map((u) => [u.product ?? "", u.serial, u.block ?? "", u.bundle ?? "", u.length_cm && u.width_cm ? formatDims(u.length_cm, u.width_cm) : "", formatQty(u.qty, u.unit_code)])}
      />
      <p className="mt-2 text-right font-semibold">{n.units.length} placas · {formatQty(n.total_qty, unit)}</p>
      <p className="mt-6 rounded-lg border border-(--border-card) p-3">{n.notice_text ?? "El texto con las fechas se completa al enviar el aviso."}</p>
      <div className="mt-8 grid grid-cols-2 gap-8">
        <div className="text-center">
          {png ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={png} alt="Firma del cliente" className="mx-auto h-24 object-contain" />
          ) : <div className="h-24" />}
          <div className="border-t border-(--ink) pt-1 text-[11px]">{n.signed_name ? `Enterado: ${n.signed_name}` : "Nombre y firma del cliente"}</div>
        </div>
        <div className="space-y-1 self-end text-[10px] text-(--ink-muted)">
          {n.sent_at && <p>Aviso enviado el {fmtTime(n.sent_at)}{n.link_sent_to ? ` a ${n.link_sent_to}` : ""}</p>}
          {n.signed_at && <p>Firmado el {fmtTime(n.signed_at)} · {n.signed_via === "enlace" ? "desde el enlace enviado al cliente" : "en persona"}</p>}
          {n.doc_hash && <p className="break-all">Huella del documento (SHA-256): <span className="font-mono">{n.doc_hash}</span></p>}
        </div>
      </div>
    </PrintSheet>
  );
}
