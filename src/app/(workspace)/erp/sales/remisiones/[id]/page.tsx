import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { DELIVERY_LINE_SELECT, DELIVERY_SELECT, DELIVERY_SLAB_SELECT, RETURNED_LINE_SELECT, type DeliveryLine, type DeliveryRow, type DeliverySlab, type ReturnedLine } from "../../deliveries-shared";
import { DeliveryView } from "./delivery-view";
import type { Statement } from "../../invoices-shared";
import { getTr } from "@/lib/i18n/server";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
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
  const [lines, people, statement] = await Promise.all([
    supabase.from("sales_delivery_lines").select(DELIVERY_LINE_SELECT).eq("delivery_id", id),
    supabase.rpc("crm_people"),
    supabase.rpc("erp_order_statement", { p_order: d.order_id }),
  ]);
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
      topic={p.has("erp.deliveries.manage") || p.has("erp.orders.read") ? "erp:deliveries:all" : `erp:orders:owner:${user.id}`}
    />
  );
}
