import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { ORDER_SELECT, type OrderRow } from "../../../sales/orders-shared";
import { QUOTE_SELECT, type QuoteRow } from "../../../sales/shared";
import { CUSTOMER_SELECT, type Address, type CustomerRow } from "../shared";
import { normalizeCredit } from "@/lib/erp/credit";
import { CustomerDetail, type Balance, type Contact, type Note, type SpecialPrice, type AllocatedRow, type DealRow } from "./customer-detail";
import { getTr } from "@/lib/i18n/server";
import { DocTasks } from "@/components/tasks/doc-tasks";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Cliente") };
}

/** Ficha del cliente (Customer Detail de SPS) con el molde de documento (ADR-105). */
export default async function ClientePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ pendiente?: string }> }) {
  const [{ id }, { pendiente }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const p = user.permissions;
  const supabase = await createClient();

  const { data } = await supabase.from("accounts").select(CUSTOMER_SELECT).eq("id", id).maybeSingle();
  // RLS responde «no encontrado» también cuando no hay permiso: no se revela si existe.
  if (!data) notFound();
  const c = data as unknown as CustomerRow;

  const canOrders = ["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own", "finance.receivables.manage"].some((x) => p.has(x));
  const [addresses, contacts, notes, balances, deals, quotes, orders, special, allocs, people, terms, parent, taxes] = await Promise.all([
    supabase.from("addresses").select("id, kind, label, street, ext_number, int_number, neighborhood, city, state, postal_code, country, is_default, is_active").eq("account_id", id).eq("is_active", true),
    supabase.from("contacts").select("id, first_name, last_name, job_title, email, phone_e164, whatsapp_e164, is_primary").eq("account_id", id).eq("is_active", true).order("is_primary", { ascending: false }),
    supabase.from("account_notes").select("id, body, created_at, created_by").eq("account_id", id).order("created_at"),
    supabase.from("v_customer_balances").select("currency_code, open_orders, open_orders_total, deposits, open_balance, last_order_at").eq("account_id", id),
    supabase.from("deals").select("id, code, name, stage, value_mxn, value_usd, owner_id, updated_at").eq("account_id", id).order("updated_at", { ascending: false }).limit(200),
    canOrders ? supabase.from("quotes").select(QUOTE_SELECT).eq("account_id", id).order("created_at", { ascending: false }).limit(200) : Promise.resolve({ data: [] }),
    canOrders ? supabase.from("sales_orders").select(ORDER_SELECT).eq("account_id", id).order("created_at", { ascending: false }).limit(200) : Promise.resolve({ data: [] }),
    supabase.from("customer_prices").select("id, currency_code, unit_code, price, valid_from, valid_to, is_active, products(sku, name)").eq("account_id", id).eq("is_active", true).limit(500),
    canOrders
      ? supabase.from("sales_order_allocations").select("id, stock_unit_id, order_id, sales_orders!inner(folio, account_id)").eq("status", "activa").eq("sales_orders.account_id", id).limit(500)
      : Promise.resolve({ data: [] }),
    supabase.rpc("crm_people"),
    supabase.from("payment_terms").select("code, name"),
    c.parent_account_id ? supabase.from("accounts").select("id, legal_name, trade_name").eq("id", c.parent_account_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("tax_rates").select("code, name"),
  ]);

  // Placas asignadas a pedidos de este cliente (pestaña «Asignado» de SPS).
  const allocList = (allocs.data ?? []) as unknown as { id: string; stock_unit_id: string; order_id: string; sales_orders: { folio: string } }[];
  const slabs = allocList.length
    ? await supabase.from("v_stock_units").select("id, serial, product_name, sku, length_cm, width_cm, qty_on_hand, unit_code, location_code").in("id", allocList.map((a) => a.stock_unit_id))
    : { data: [] };
  const slabMap = new Map(((slabs.data ?? []) as { id: string; serial: string; product_name: string; sku: string; length_cm: number | null; width_cm: number | null; qty_on_hand: number; unit_code: string; location_code: string | null }[]).map((s) => [s.id, s]));
  const allocated: AllocatedRow[] = allocList.flatMap((a) => {
    const s = slabMap.get(a.stock_unit_id);
    return s ? [{ ...s, id: a.id, order_id: a.order_id, folio: a.sales_orders.folio }] : [];
  });

  // Crédito y candado (ADR-132): lo ven Finanzas, Dirección y Contador.
  const canSeeCredit = p.has("finance.credit.manage") || p.has("finance.receivables.manage") || p.has("finance.read");
  const credit = canSeeCredit && c.is_customer ? normalizeCredit((await supabase.rpc("erp_customer_credit_status", { p_account: id })).data) : null;
  const parentRow = parent.data as { id: string; legal_name: string; trade_name: string | null } | null;
  return (
    <CustomerDetail
      customer={c}
      addresses={(addresses.data ?? []) as Address[]}
      contacts={(contacts.data ?? []) as Contact[]}
      notes={(notes.data ?? []) as Note[]}
      balances={(balances.data ?? []) as Balance[]}
      deals={(deals.data ?? []) as DealRow[]}
      quotes={(quotes.data ?? []) as unknown as QuoteRow[]}
      orders={(orders.data ?? []) as unknown as OrderRow[]}
      special={(special.data ?? []) as unknown as SpecialPrice[]}
      allocated={allocated}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      terms={Object.fromEntries(((terms.data ?? []) as { code: string; name: string }[]).map((t) => [t.code, t.name]))}
      taxes={Object.fromEntries(((taxes.data ?? []) as { code: string; name: string }[]).map((t) => [t.code, t.name]))}
      parent={parentRow ? { id: parentRow.id, name: parentRow.trade_name || parentRow.legal_name } : null}
      userId={user.id}
      accountsTopic={p.has("crm.accounts.read_all") ? "crm:accounts:all" : `crm:accounts:owner:${user.id}`}
      canEdit={p.has("crm.accounts.update_all") || ((c.owner_id === user.id || c.secondary_owner_id === user.id || c.created_by === user.id) && p.has("crm.accounts.update_own")) || p.has("finance.credit.manage")}
      canDelete={p.has("crm.accounts.update_all") || ((c.owner_id === user.id || c.created_by === user.id) && p.has("crm.accounts.update_own"))}
      canArchive={p.has("crm.accounts.update_all")}
      canStatement={p.has("finance.read") || p.has("finance.receivables.manage")}
      canAddContact={p.has("crm.accounts.create") || p.has("crm.accounts.update_all") || c.owner_id === user.id}
      tasks={<DocTasks docType="cliente" docId={c.id} docLabel={`Cliente ${c.trade_name || c.legal_name}`} focus={pendiente} className="max-lg:order-2" />}
      canSeeCredit={canSeeCredit}
      credit={credit}
    />
  );
}
