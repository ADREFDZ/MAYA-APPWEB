import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { DELIVERY_LINE_SELECT, DELIVERY_SELECT, DELIVERY_SLAB_SELECT, RETURNED_LINE_SELECT, type DeliveryLine, type DeliveryRow, type DeliverySlab, type ReturnedLine } from "../../deliveries-shared";
import { DeliveryView } from "./delivery-view";
import { normalizeCredit } from "@/lib/erp/credit";
import { ACT_SELECT, PHOTO_SELECT, type ActLine, type DeliveryAct, type DeliveryPhoto } from "../../acts-shared";
import type { Statement } from "../../invoices-shared";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Remisión") };
}

const PERMS = ["erp.orders.read", "erp.orders.manage", "erp.deliveries.manage", "finance.receivables.manage", "crm.deals.read", "crm.deals.read_own"];

/** Hoja de surtido / remisión (Delivery Slip de SPS, ADR-045). */
export default async function RemisionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const { data } = await supabase.from("sales_deliveries").select(DELIVERY_SELECT).eq("id", id).maybeSingle();
  if (!data) notFound();
  const d = data as unknown as DeliveryRow;
  const [lines, people, statement, photoRows, actRow, credit] = await Promise.all([
    supabase.from("sales_delivery_lines").select(DELIVERY_LINE_SELECT).eq("delivery_id", id),
    supabase.rpc("crm_people"),
    supabase.rpc("erp_order_statement", { p_order: d.order_id }),
    supabase.from("sales_delivery_photos").select(PHOTO_SELECT).eq("delivery_id", id).order("created_at"),
    supabase.from("sales_delivery_acts").select(ACT_SELECT).eq("delivery_id", id).maybeSingle(),
    // Crédito y candado del cliente (ADR-132): la base vuelve a revisarlo al confirmar la salida.
    d.sales_orders?.account_id ? supabase.rpc("erp_customer_credit_status", { p_account: d.sales_orders.account_id }) : Promise.resolve({ data: null }),
  ]);
  // Fotos en bucket privado: enlaces temporales (1 h) solo para quien puede ver la remisión.
  const photoList = (photoRows.data ?? []) as Omit<DeliveryPhoto, "url">[];
  const signedUrls = photoList.length ? (await supabase.storage.from("remisiones").createSignedUrls(photoList.map((x) => x.path), 3600)).data ?? [] : [];
  const urlByPath = new Map(signedUrls.map((s) => [s.path, s.signedUrl]));
  const st = (statement.data ?? null) as Statement | null;
  const list = (lines.data ?? []) as unknown as DeliveryLine[];
  const unitIds = list.map((l) => l.stock_unit_id).filter(Boolean) as string[];
  const [slabs, returned] = await Promise.all([
    unitIds.length ? supabase.from("v_stock_units").select(DELIVERY_SLAB_SELECT).in("id", unitIds) : Promise.resolve({ data: [] }),
    d.status === "entregada" && list.length
      ? supabase.from("sales_return_lines").select(RETURNED_LINE_SELECT).in("delivery_line_id", list.map((l) => l.id))
      : Promise.resolve({ data: [] }),
  ]);
  return (
    <DeliveryView
      delivery={d}
      lines={list.sort((a, b) => (a.sales_order_lines?.position ?? 0) - (b.sales_order_lines?.position ?? 0))}
      slabs={Object.fromEntries(((slabs.data ?? []) as DeliverySlab[]).map((s) => [s.id, s]))}
      returned={Object.fromEntries(((returned.data ?? []) as unknown as ReturnedLine[]).map((r) => [r.delivery_line_id, r]))}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      userId={user.id}
      canWarehouse={p.has("erp.deliveries.manage")}
      canAuthorize={p.has("erp.discounts.approve") || p.has("finance.receivables.manage") || p.has("finance.credit.manage")}
      canCancel={p.has("erp.deliveries.manage") || p.has("erp.orders.manage")}
      statementRow={st?.rows.find((r) => r.delivery_id === id) ?? null}
      available={Number(st?.available ?? 0)}
      canCollect={p.has("finance.receivables.manage")}
      credit={normalizeCredit(credit.data)}
      canAuthorizeHold={p.has("finance.credit.manage")}
      photos={photoList.map((x) => ({ ...x, url: urlByPath.get(x.path) ?? null }))}
      act={(actRow.data ?? null) as DeliveryAct | null}
      actLines={list.map((l): ActLine => {
        const s = l.stock_unit_id ? ((slabs.data ?? []) as DeliverySlab[]).find((x) => x.id === l.stock_unit_id) : null;
        return { line_id: l.id, stock_unit_id: l.stock_unit_id, serial: s?.serial ?? null, product: l.sales_order_lines?.description ?? null, block: s?.block ?? null, qty: Number(l.qty), unit_code: l.unit_code, image_path: null, condition: null, note: null };
      })}
      canAct={p.has("erp.deliveries.manage") || p.has("finance.receivables.manage") || (p.has("erp.orders.manage") && (d.sales_orders?.owner_id === user.id || p.has("crm.deals.update_all")))}
      topic={p.has("erp.deliveries.manage") || p.has("erp.orders.read") ? "erp:deliveries:all" : `erp:orders:owner:${user.id}`}
    />
  );
}
