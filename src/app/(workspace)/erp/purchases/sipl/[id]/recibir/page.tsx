import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { DEFAULT_RULES, type ReceivingRules } from "@/lib/erp/receiving";
import { SIPL_LINE_SELECT, SIPL_SELECT, SIPL_SLAB_SELECT, type SiplLine, type SiplRow, type SiplSlab } from "../../../shared";
import { ReceiveView, type Check } from "./receive-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Recibir contenedor") };
}

/** Recepción guiada (I-3, ADR-072): Almacén revisa placa por placa y al final la SIPL entra a existencia. */
export default async function RecibirSiplPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.inventory.manage")) redirect(`/erp/purchases/sipl/${id}`);
  const supabase = await createClient();
  const [sipl, lines, checks, rules, wh, people] = await Promise.all([
    supabase.from("supplier_invoices").select(SIPL_SELECT).eq("id", id).maybeSingle(),
    supabase.from("supplier_invoice_lines").select(SIPL_LINE_SELECT).eq("sipl_id", id).not("product_id", "is", null).order("position"),
    supabase.from("sipl_receipt_checks").select("stock_unit_id, result, length_cm, width_cm, qty, notes, checked_by, checked_at").eq("sipl_id", id),
    supabase.from("inventory_settings").select("sample_per_block, measure_wins, damaged_to").maybeSingle(),
    supabase.from("warehouses").select("id, code, name").eq("is_active", true).eq("holds_stock", true).order("code"),
    supabase.rpc("crm_people"),
  ]);
  if (!sipl.data) notFound();
  const s = sipl.data as unknown as SiplRow;
  if (s.status !== "capturada") redirect(`/erp/purchases/sipl/${id}`);
  const lineList = (lines.data ?? []) as unknown as SiplLine[];
  const slabs = lineList.length
    ? ((await supabase.from("stock_units").select(SIPL_SLAB_SELECT).in("supplier_invoice_line_id", lineList.map((l) => l.id)).eq("logistics_status", "en_transito").order("serial")).data ?? [])
    : [];
  const list = (slabs as unknown as SiplSlab[]).sort((a, b) => serialNo(a.serial) - serialNo(b.serial));
  // Pedido al que ya va asignada cada placa (SPS: «To be Allocated to Customer/SO»): Almacén la aparta al recibir.
  const alloc = list.length
    ? ((await supabase.from("v_stock_units").select("id, alloc_order_folio").in("id", list.map((u) => u.id)).not("alloc_order_folio", "is", null)).data ?? [])
    : [];

  return (
    <ReceiveView
      sipl={s}
      lines={lineList}
      slabs={list}
      initialChecks={Object.fromEntries(((checks.data ?? []) as (Check & { stock_unit_id: string })[]).map(({ stock_unit_id, ...c }) => [stock_unit_id, c]))}
      rules={(rules.data as ReceivingRules | null) ?? DEFAULT_RULES}
      warehouses={(wh.data ?? []) as { id: string; code: string; name: string }[]}
      allocations={Object.fromEntries((alloc as { id: string; alloc_order_folio: string }[]).map((a) => [a.id, a.alloc_order_folio]))}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      userId={user.id}
    />
  );
}

const serialNo = (s: string) => Number(s.match(/-(\d+)$/)?.[1] ?? 0);
