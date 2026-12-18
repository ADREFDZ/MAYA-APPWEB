import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { PURCHASING_PERMS, canManageBills, type LandedData, SIPL_LINE_SELECT, SIPL_SELECT, SIPL_SLAB_SELECT, canSeePurchaseCosts, type PurchaseCosts, type SiplLine, type SiplRow, type SiplSlab } from "../../shared";
import { SiplView } from "./sipl-view";
import { DocPaymentsCard } from "../../doc-payments-card";
import { SiplDocsCard, ShipmentTimeline } from "./docs-card";
import { ReconCard } from "./recon-card";
import { FinalCostCard } from "./final-cost-card";
import { DEFAULT_PRICE_SETTINGS, type PriceSettings } from "@/lib/erp/pricing";
import { DATE_EVENT_SELECT, DOC_TYPE_SELECT, SIPL_DOC_SELECT, type DateEvent, type DocType, type Recon, type SiplDoc, type TariffFraction } from "../../shared";
import { canManagePayments, canReadPayments, type DocPayments } from "../../../accounting/pagos-proveedores/shared";
import { getTr } from "@/lib/i18n/server";
import { DocTasks } from "@/components/tasks/doc-tasks";
import { ScheduledPaymentsCard } from "../../scheduled-payments-card";
import { loadScheduled, scheduledAccess } from "../../scheduled-data";
import { SiplClaimsCard, type SiplClaim } from "./claims-card";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("SIPL") };
}

/** Supplier Invoice / Packing List (SPS): pasos 1 packing list → 2 etiquetas → 3 recibir inventario. */
export default async function SiplDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ pendiente?: string }> }) {
  const [{ id }, { pendiente }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!PURCHASING_PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const [sipl, lines, people, wh, checks, docTypes, docs, events, docCfg] = await Promise.all([
    supabase.from("supplier_invoices").select(SIPL_SELECT).eq("id", id).maybeSingle(),
    supabase.from("supplier_invoice_lines").select(SIPL_LINE_SELECT).eq("sipl_id", id).order("position"),
    supabase.rpc("crm_people"),
    supabase.from("warehouses").select("id, code, name").eq("is_active", true).eq("holds_stock", true).order("code"),
    // Revisión de la recepción guiada (I-3): quién marcó qué, y qué placas no llegaron.
    supabase.from("sipl_receipt_checks").select("stock_unit_id, result, notes").eq("sipl_id", id),
    // Documentos del embarque (la base no da los «con precios» a quien no ve costos) y su seguimiento de fechas.
    supabase.from("import_document_types").select(DOC_TYPE_SELECT).eq("scope", "sipl").order("position"),
    supabase.from("sipl_documents").select(SIPL_DOC_SELECT).eq("sipl_id", id).order("created_at"),
    supabase.from("sipl_date_events").select(DATE_EVENT_SELECT).eq("sipl_id", id).order("created_at"),
    supabase.from("import_document_settings").select("ai_enabled").maybeSingle(),
  ]);
  if (!sipl.data) notFound();
  const showCosts = canSeePurchaseCosts(p);
  const siplRow = sipl.data as unknown as SiplRow;
  // Importes aparte: Almacén recibe sin verlos (la base no se los da).
  const costs = showCosts ? ((await supabase.rpc("erp_purchase_costs", { p_po: siplRow.po_id })).data as PurchaseCosts | null) : null;
  const list = ((lines.data ?? []) as unknown as SiplLine[]).map((l) => ({ ...l, unit_cost: Number(costs?.sipl_lines[l.id]?.unit_cost ?? 0), line_total: Number(costs?.sipl_lines[l.id]?.line_total ?? 0) }));
  const slabs = list.length
    ? await supabase.from("stock_units").select(SIPL_SLAB_SELECT).in("supplier_invoice_line_id", list.map((l) => l.id)).order("serial")
    : { data: [] };
  const canPurchase = p.has("erp.purchasing.manage");
  // Reparto del costo aterrizado (Freight Bills de SPS): solo quien ve costos de compra o Cuentas por pagar.
  const landed = showCosts || p.has("finance.payables.manage") ? ((await supabase.rpc("erp_sipl_landed", { p_sipl: id })).data as LandedData | null) : null;
  const canWarehouse = p.has("erp.inventory.manage");
  const payments = canReadPayments(p) ? ((await supabase.rpc("erp_doc_payments", { p_doc_type: "sipl", p_doc: id })).data as DocPayments | null) : null;
  // Conciliación de la importación (pedimento): quien ve costos de compra.
  const recon = showCosts && siplRow.status !== "cancelada" ? ((await supabase.rpc("erp_sipl_reconcile", { p_sipl: id })).data as Recon | null) : null;
  // Costo final y precio sugerido (ADR-116): fracciones, márgenes, precio de lista en pesos y origen de cada material.
  const productIds = Array.from(new Set((landed?.lines ?? []).map((l) => l.product_id).filter((x): x is string => !!x)));
  const pricingData = showCosts && landed && productIds.length
    ? await Promise.all([
        supabase.from("tariff_fractions").select("code, description, igi_rate, is_active").order("position").order("code"),
        supabase.from("sales_settings").select("min_margin_imported, min_margin_national, list_margin, commission_pct").limit(1).maybeSingle(),
        supabase.from("product_prices").select("product_id, unit_code, price").eq("price_list", "lista").eq("currency_code", "MXN").eq("is_active", true).in("product_id", productIds),
        supabase.from("products").select("id, origin, unit_code").in("id", productIds),
      ])
    : null;
  const priceSettings: PriceSettings = pricingData?.[1].data
    ? (Object.fromEntries(Object.entries(pricingData[1].data).map(([k, v]) => [k, Number(v)])) as PriceSettings)
    : DEFAULT_PRICE_SETTINGS;
  const productUnit = Object.fromEntries(((pricingData?.[3].data ?? []) as { id: string; unit_code: string }[]).map((x) => [x.id, x.unit_code]));
  const listMxn = Object.fromEntries(
    ((pricingData?.[2].data ?? []) as { product_id: string; unit_code: string; price: number }[]).filter((x) => x.unit_code === productUnit[x.product_id]).map((x) => [x.product_id, Number(x.price)]),
  );
  const national = Object.fromEntries(((pricingData?.[3].data ?? []) as { id: string; origin: string | null }[]).map((x) => [x.id, x.origin === "México" || x.origin === "Mexico"]));
  // Pagos programados (ADR-120), p. ej. el saldo contra copia de BL o los honorarios del agente.
  const spAccess = scheduledAccess(p, showCosts);
  const sched = spAccess.read ? await loadScheduled(supabase, { type: "sipl", id }, siplRow.supplier_id) : null;
  // Reclamos al proveedor (ADR-124): quien ve costos de compra (los importes son costo).
  const claimData = showCosts
    ? await Promise.all([
        supabase.from("supplier_claims").select("id, folio, status, total, currency_code, sent_at, supplier_claim_lines(count)").eq("sipl_id", id).order("created_at"),
        supabase.rpc("erp_claim_candidates", { p_sipl: id }),
      ])
    : null;
  const claims: SiplClaim[] = ((claimData?.[0].data ?? []) as { id: string; folio: string; status: SiplClaim["status"]; total: number; currency_code: string; sent_at: string | null; supplier_claim_lines: { count: number }[] }[])
    .map((c) => ({ id: c.id, folio: c.folio, status: c.status, total: Number(c.total), currency_code: c.currency_code, sent_at: c.sent_at, lines: c.supplier_claim_lines?.[0]?.count ?? 0 }));
  const claimFree = ((claimData?.[1].data ?? []) as { result: string; in_claim: string | null }[]).filter((c) => !c.in_claim);
  const peopleMap = Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
  return (
    <SiplView
      sipl={{ ...siplRow, subtotal: Number(costs?.sipls[siplRow.id]?.subtotal ?? 0), total: Number(costs?.sipls[siplRow.id]?.total ?? 0) }}
      lines={list}
      slabs={((slabs.data ?? []) as unknown as SiplSlab[]).sort((a, b) => serialNo(a.serial) - serialNo(b.serial))}
      warehouses={(wh.data ?? []) as { id: string; code: string; name: string }[]}
      checks={Object.fromEntries(((checks.data ?? []) as { stock_unit_id: string; result: "bien" | "danada" | "falta"; notes: string | null }[]).map((c) => [c.stock_unit_id, c]))}
      people={peopleMap}
      userId={user.id}
      canPurchase={canPurchase}
      canPackingList={canPurchase || canWarehouse}
      canReceive={canWarehouse}
      showCosts={showCosts}
      landed={landed}
      canBills={canManageBills(p)}
      rest={
        <>
          {claimData && (
            <SiplClaimsCard
              siplId={id}
              claims={claims}
              pending={{ missing: claimFree.filter((c) => c.result === "falta").length, damaged: claimFree.filter((c) => c.result === "danada").length }}
              canManage={canPurchase}
              received={siplRow.status === "recibida"}
            />
          )}
          <DocTasks docType="sipl" docId={siplRow.id} docLabel={`SIPL ${siplRow.folio}`} focus={pendiente} canCreate={siplRow.status !== "cancelada"} />
          <ShipmentTimeline
            sipl={siplRow}
            events={(events.data ?? []) as DateEvent[]}
            docs={(docs.data ?? []) as SiplDoc[]}
            types={(docTypes.data ?? []) as DocType[]}
            people={peopleMap}
            userId={user.id}
          />
          <SiplDocsCard
            sipl={siplRow}
            types={(docTypes.data ?? []) as DocType[]}
            docs={(docs.data ?? []) as SiplDoc[]}
            events={(events.data ?? []) as DateEvent[]}
            people={peopleMap}
            userId={user.id}
            canManage={canPurchase || p.has("erp.landed_cost.manage")}
            canApply={canPurchase}
            canWarehouse={canWarehouse}
            showCosts={showCosts}
            aiEnabled={docCfg.data?.ai_enabled !== false}
            packLines={list.filter((l) => l.product_id).map((l) => ({
              id: l.id, description: l.description ?? l.products?.name ?? "—", sku: l.products?.sku ?? null,
              unit_code: l.unit_code ?? l.products?.unit_code ?? null, billed_qty: Number(l.billed_qty),
              existing: ((slabs.data ?? []) as unknown as SiplSlab[]).filter((u) => u.supplier_invoice_line_id === l.id).length,
            }))}
          />
          {pricingData && landed && !pricingData[0].error && (
            <FinalCostCard
              lines={landed.lines}
              fractions={(pricingData[0].data ?? []) as TariffFraction[]}
              settings={priceSettings}
              listMxn={listMxn}
              national={national}
              pedimentoFraction={recon?.pedimento?.fraccion ?? null}
              reconciled={!!recon?.reconciled_at}
              canEdit={canPurchase || p.has("erp.landed_cost.manage")}
              open={siplRow.status !== "cancelada"}
            />
          )}
          {recon && (
            <ReconCard
              siplId={id}
              data={recon}
              people={peopleMap}
              userId={user.id}
              canManage={canPurchase || p.has("finance.payables.manage") || p.has("erp.landed_cost.manage")}
            />
          )}
          {sched && (
            <ScheduledPaymentsCard
              doc={{ type: "sipl", id, label: `SIPL ${siplRow.folio}`, currency: siplRow.currency_code, total: Number(costs?.sipls[siplRow.id]?.total ?? 0), terms: siplRow.payment_terms_text, supplierTerms: sched.supplierTerms, eta: siplRow.eta }}
              initial={sched.rows}
              canManage={spAccess.manage}
              canPay={spAccess.pay}
              open={siplRow.status !== "cancelada"}
            />
          )}
          {payments && siplRow.status !== "cancelada" && <DocPaymentsCard docType="sipl" docId={id} data={payments} canManage={canManagePayments(p)} />}
        </>
      }
    />
  );
}

const serialNo = (s: string) => Number(s.match(/-(\d+)$/)?.[1] ?? 0);
