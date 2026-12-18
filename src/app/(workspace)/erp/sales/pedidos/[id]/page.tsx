import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { ORDER_LINE_SELECT, ORDER_SELECT, type Allocation, type OrderLine, type OrderNote, type OrderRow, type Payment } from "../../orders-shared";
import { normalizeCredit } from "@/lib/erp/credit";
import { OrderView, type AllocatedSlab, type BankOption, type OrderDelivery } from "./order-view";
import type { Statement } from "../../invoices-shared";
import { SELECTION_FIELDS, type SelectionSheet } from "../../selection-shared";
import { NOTICE_FIELDS, type ReadyNotice } from "../../notice-shared";
import { getTr } from "@/lib/i18n/server";
import { DocTasks } from "@/components/tasks/doc-tasks";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Pedido") };
}

/**
 * Pedido de venta (vSaleOrder de SPS, ADR-042): encabezado (cliente, obra, vendedor, ubicación, tipo), líneas con
 * sus placas asignadas, anticipos y saldo. Asignar una placa la aparta para el pedido; NO la saca del inventario
 * (la salida física y la entrega son eventos aparte).
 */
export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ cobrar?: string; pendiente?: string }> }) {
  const [{ id }, { pendiente }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own", "finance.receivables.manage"].some((x) => p.has(x))) redirect("/");

  const supabase = await createClient();
  const { data: order } = await supabase.from("sales_orders").select(ORDER_SELECT).eq("id", id).maybeSingle();
  if (!order) notFound();
  const o = order as unknown as OrderRow;

  const [lines, allocations, payments, warehouses, contacts, terms, people, settings, notes, sellers, deliveries, banks, statement, sheets, notices, sp, credit] = await Promise.all([
    supabase.from("sales_order_lines").select(ORDER_LINE_SELECT).eq("order_id", id).order("position"),
    supabase.from("sales_order_allocations").select("id, order_line_id, stock_unit_id, status, allocated_at, allocated_by, released_at, release_reason").eq("order_id", id).order("allocated_at"),
    supabase.from("sales_order_payments").select("id, folio, received_on, amount, currency_code, exchange_rate, method, reference, deposit_to, invoice_id, notes, status, voided_on, void_reason, created_by").eq("order_id", id).order("received_on"),
    supabase.from("warehouses").select("id, code, name, is_active").order("code"),
    supabase.from("contacts").select("id, first_name, last_name").eq("account_id", o.account_id).eq("is_active", true),
    supabase.from("payment_terms").select("code, name").eq("is_active", true).order("position"),
    supabase.rpc("crm_people"),
    supabase.from("sales_settings").select("discount_max_pct, min_deposit_pct, storage_fee").maybeSingle(),
    supabase.from("sales_order_notes").select("id, body, created_at, created_by").eq("order_id", id).order("created_at"),
    // Vendedores del equipo de ventas (para «Vendedor 2»).
    supabase.from("crm_sales_team").select("user_id").eq("is_active", true),
    supabase.from("sales_deliveries").select("id, folio, status, created_at, delivered_on, authorized_at, sales_delivery_lines(order_line_id, stock_unit_id, qty)").eq("order_id", id).order("created_at"),
    supabase.from("bank_accounts").select("id, bank_name, currency_code, account_number").eq("is_active", true).order("position").order("bank_name"),
    supabase.rpc("erp_order_statement", { p_order: id }),
    supabase.from("sales_selection_sheets").select(SELECTION_FIELDS).eq("order_id", id).order("created_at", { ascending: false }),
    supabase.from("sales_ready_notices").select(NOTICE_FIELDS).eq("order_id", id).neq("status", "reemplazada").order("created_at", { ascending: false }),
    searchParams,
    // Crédito y candado del cliente (ADR-132): solo aviso, no bloquea vender.
    supabase.rpc("erp_customer_credit_status", { p_account: o.account_id }),
  ]);

  const allocs = (allocations.data ?? []) as Allocation[];
  const unitIds = [...new Set(allocs.map((a) => a.stock_unit_id))];
  const slabs = unitIds.length
    ? await supabase.from("v_stock_units").select("id, serial, barcode, block, bundle, supplier_ref, length_cm, width_cm, qty_on_hand, warehouse_code, location_code, status").in("id", unitIds)
    : { data: [] };
  const slabMap: Record<string, AllocatedSlab> = Object.fromEntries(((slabs.data ?? []) as AllocatedSlab[]).map((s) => [s.id, s]));

  const peopleList = ((people.data ?? []) as { id: string; name: string }[]);
  const teamIds = new Set(((sellers.data ?? []) as { user_id: string }[]).map((x) => x.user_id));
  const sellerList = teamIds.size ? peopleList.filter((x) => teamIds.has(x.id)) : peopleList;

  // Editar: vendedor dueño o quien edita todos los deals (la base de datos lo vuelve a validar).
  const canEdit = p.has("erp.orders.manage") && (o.owner_id === user.id || o.secondary_owner_id === user.id || p.has("crm.deals.update_all"));

  return (
    <OrderView
      order={o}
      credit={normalizeCredit(credit.data)}
      lines={(lines.data ?? []) as unknown as OrderLine[]}
      allocations={allocs}
      slabs={slabMap}
      payments={(payments.data ?? []) as Payment[]}
      notes={(notes.data ?? []) as OrderNote[]}
      deliveries={(deliveries.data ?? []) as unknown as OrderDelivery[]}
      sellers={sellerList}
      warehouses={(warehouses.data ?? []) as { id: string; code: string; name: string; is_active: boolean }[]}
      contacts={((contacts.data ?? []) as { id: string; first_name: string; last_name: string | null }[]).map((c) => ({ id: c.id, name: [c.first_name, c.last_name].filter(Boolean).join(" ") }))}
      terms={(terms.data ?? []) as { code: string; name: string }[]}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      discountMax={Number(settings.data?.discount_max_pct ?? 0)}
      minDepositPct={Number(o.min_deposit_pct ?? (settings.data as { min_deposit_pct?: number } | null)?.min_deposit_pct ?? 70)}
      minDepositFromDeal={o.min_deposit_pct != null}
      userId={user.id}
      topic={p.has("erp.orders.read") || p.has("crm.deals.read") || p.has("finance.receivables.manage") ? "erp:orders:all" : `erp:orders:owner:${user.id}`}
      canEdit={canEdit}
      canExtendHold={canEdit || p.has("erp.holds.release_any")}
      canApprove={p.has("erp.discounts.approve")}
      canCollect={p.has("finance.receivables.manage")}
      canDeliver={p.has("erp.deliveries.manage")}
      canNote={["erp.orders.manage", "erp.orders.read", "finance.receivables.manage"].some((x) => p.has(x))}
      canSeeStock={p.has("erp.inventory.read") || p.has("erp.inventory.manage")}
      taskTopic={p.has("crm.deals.read") ? "crm:tasks:all" : `crm:tasks:owner:${user.id}`}
      tasks={<DocTasks docType="pedido" docId={id} docLabel={`Pedido ${(order as { folio: string }).folio}`} focus={pendiente} canCreate={(order as { status: string }).status !== "cancelado"} />}
      banks={(banks.data ?? []) as BankOption[]}
      statement={(statement.data ?? null) as Statement | null}
      sheets={(sheets.data ?? []) as unknown as SelectionSheet[]}
      canSelect={canEdit || p.has("finance.receivables.manage")}
      notices={(notices.data ?? []) as unknown as ReadyNotice[]}
      storageFee={(settings.data as { storage_fee?: number | null } | null)?.storage_fee ?? null}
      canNotice={canEdit || p.has("finance.receivables.manage") || p.has("erp.deliveries.manage")}
      payInvoice={sp.cobrar && /^[0-9a-f-]{36}$/.test(sp.cobrar) ? sp.cobrar : null}
    />
  );
}
