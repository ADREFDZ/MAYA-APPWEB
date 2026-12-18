import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { QUOTE_SELECT, type QuoteLine, type QuoteRow } from "../../shared";
import { normalizeCredit } from "@/lib/erp/credit";
import { QuoteEditor, type ProductOpt } from "./quote-editor";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Cotización") };
}

/** Cotización (Fase 2, ADR-038): encabezado, líneas, totales y su flujo (revisión, aprobación, envío). */
export default async function QuotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ placas?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  // Placas elegidas en Inventario → «Agregar a cotización» (UX-1): se ponen en sus líneas sin guardar.
  const addUnitIds = typeof sp.placas === "string" ? sp.placas.split(",").filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 200) : [];
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own"].some((x) => p.has(x))) redirect("/");

  const supabase = await createClient();
  const { data: quote } = await supabase.from("quotes").select(QUOTE_SELECT).eq("id", id).maybeSingle();
  if (!quote) notFound();
  const q = quote as unknown as QuoteRow;

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
  const [lines, units, products, prices, taxes, terms, contacts, settings, siblings, people, special, order, dealContacts, priceCfg, credit] = await Promise.all([
    supabase.from("quote_lines").select("id, position, line_kind, product_id, description, unit_code, qty, unit_price, discount_pct, notes, sold_as, hide_line, purchasing_note, quote_line_units(stock_unit_id)").eq("quote_id", id).order("position"),
    supabase.from("units_of_measure").select("code").eq("is_active", true).order("code"),
    supabase.from("products").select("id, sku, name, unit_code, product_type, stock_kind, image_path").eq("is_active", true).order("name").limit(5000),
    supabase.from("product_prices").select("product_id, currency_code, price").eq("price_list", "lista").eq("is_active", true).limit(10000),
    supabase.from("tax_rates").select("code, name, rate").eq("is_active", true).order("code"),
    supabase.from("payment_terms").select("code, name").eq("is_active", true).order("position"),
    supabase.from("contacts").select("id, first_name, last_name").eq("account_id", q.account_id).eq("is_active", true),
    supabase.from("sales_settings").select("discount_max_pct").maybeSingle(),
    supabase.from("quotes").select("id, folio, status, currency_code").eq("deal_id", q.deal_id).order("version"),
    supabase.rpc("crm_people"),
    // Precios por cliente vigentes hoy (Customer Price List): se usan antes que la lista.
    supabase.from("customer_prices").select("product_id, currency_code, price").eq("account_id", q.account_id).eq("is_active", true).lte("valid_from", today).or(`valid_to.is.null,valid_to.gte.${today}`),
    // Pedido que nació de esta cotización (si ya se aceptó). Si la migración de pedidos no corre aún, queda vacío.
    supabase.from("sales_orders").select("id, folio").eq("quote_id", id).maybeSingle(),
    // Contactos del proyecto (deal): pueden ser de otra empresa o sin empresa, p. ej. el arquitecto (ADR-057).
    supabase.from("deal_contacts").select("is_primary, contact:contacts(id, first_name, last_name)").eq("deal_id", q.deal_id).order("is_primary", { ascending: false }),
    // Comisión de venta para la rentabilidad estimada (ADR-116); aparte para no afectar lo demás si falta la columna.
    supabase.from("sales_settings").select("commission_pct").maybeSingle(),
    // Crédito y candado del cliente (ADR-132): solo aviso.
    q.account_id ? supabase.rpc("erp_customer_credit_status", { p_account: q.account_id }) : Promise.resolve({ data: null }),
  ]);
  type ContactRow = { id: string; first_name: string; last_name: string | null };
  const contactOptions = new Map<string, string>();
  for (const r of (dealContacts.data ?? []) as unknown as { contact: ContactRow | null }[]) {
    if (r.contact) contactOptions.set(r.contact.id, [r.contact.first_name, r.contact.last_name].filter(Boolean).join(" "));
  }
  for (const c of (contacts.data ?? []) as ContactRow[]) {
    if (!contactOptions.has(c.id)) contactOptions.set(c.id, [c.first_name, c.last_name].filter(Boolean).join(" "));
  }
  const specialMap = new Map<string, Record<string, number>>();
  for (const r of (special.data ?? []) as { product_id: string; currency_code: string; price: number }[]) {
    specialMap.set(r.product_id, { ...(specialMap.get(r.product_id) ?? {}), [r.currency_code]: Number(r.price) });
  }

  const priceMap = new Map<string, Record<string, number>>();
  for (const r of (prices.data ?? []) as { product_id: string; currency_code: string; price: number }[]) {
    priceMap.set(r.product_id, { ...(priceMap.get(r.product_id) ?? {}), [r.currency_code]: Number(r.price) });
  }
  const productOpts: ProductOpt[] = ((products.data ?? []) as { id: string; sku: string; name: string; unit_code: string; product_type: string; stock_kind: string; image_path: string | null }[]).map((x) => ({
    ...x,
    prices: priceMap.get(x.id) ?? {},
    special: specialMap.get(x.id) ?? {},
  }));
  const initialLines: QuoteLine[] = ((lines.data ?? []) as unknown as (QuoteLine & { id: string; quote_line_units: { stock_unit_id: string }[] })[]).map((l) => ({
    id: l.id,
    line_kind: l.line_kind,
    product_id: l.product_id,
    description: l.description,
    unit_code: l.unit_code,
    qty: Number(l.qty),
    unit_price: Number(l.unit_price),
    discount_pct: Number(l.discount_pct),
    notes: l.notes,
    stock_unit_ids: (l.quote_line_units ?? []).map((u) => u.stock_unit_id),
    sold_as: !!l.sold_as,
    hide_line: !!l.hide_line,
    purchasing_note: l.purchasing_note ?? null,
  }));

  return (
    <QuoteEditor
      quote={q}
      credit={normalizeCredit(credit.data)}
      initialLines={initialLines}
      products={productOpts}
      units={((units.data ?? []) as { code: string }[]).map((u) => u.code)}
      taxes={(taxes.data ?? []) as { code: string; name: string; rate: number }[]}
      terms={(terms.data ?? []) as { code: string; name: string }[]}
      contacts={Array.from(contactOptions, ([cid, name]) => ({ id: cid, name }))}
      siblings={(siblings.data ?? []) as { id: string; folio: string; status: string; currency_code: string }[]}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      discountMax={Number(settings.data?.discount_max_pct ?? 0)}
      commissionPct={Number((priceCfg.data as { commission_pct?: number } | null)?.commission_pct ?? 0.1)}
      canEdit={p.has("erp.orders.manage")}
      canApprove={p.has("erp.discounts.approve")}
      canSeeStock={p.has("erp.inventory.read") || p.has("erp.inventory.manage")}
      order={(order.data as { id: string; folio: string } | null) ?? null}
      taskTopic={p.has("crm.deals.read") ? "crm:tasks:all" : `crm:tasks:owner:${user.id}`}
      userId={user.id}
      addUnitIds={addUnitIds}
    />
  );
}
