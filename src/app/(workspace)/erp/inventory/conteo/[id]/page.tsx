import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { CountView, type CountDetail, type ExpectedRow, type ScanRow } from "./count-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Conteo físico") };
}
const READERS = ["erp.inventory.read", "erp.inventory.manage", "erp.inventory.adjust", "erp.inventory.approve"];

export default async function ConteoDetallePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!READERS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const [count, expected, scans, people] = await Promise.all([
    supabase.from("inventory_counts").select("id, folio, warehouse_id, product_id, status, notes, expected_units, started_at, started_by, closed_at, closed_by, close_notes, warehouses(code, name), products(sku, name)").eq("id", id).maybeSingle(),
    supabase.from("inventory_count_expected").select("stock_unit_id, qty, stock_units(serial, barcode, block, bundle, status, products(name, sku, unit_code), warehouse_locations(code))").eq("count_id", id).limit(10000),
    supabase.from("inventory_count_scans").select("id, code, stock_unit_id, result, scanned_at, scanned_by, stock_units(serial, status, products(name))").eq("count_id", id).order("scanned_at", { ascending: false }).limit(10000),
    supabase.rpc("crm_people"),
  ]);
  if (!count.data) notFound();
  const { data: locs } = await supabase.from("warehouse_locations").select("id, code").eq("warehouse_id", (count.data as { warehouse_id: string }).warehouse_id).eq("is_active", true).order("code");
  return (
    <CountView
      count={count.data as unknown as CountDetail}
      expected={(expected.data ?? []) as unknown as ExpectedRow[]}
      initialScans={(scans.data ?? []) as unknown as ScanRow[]}
      locations={(locs ?? []).map((l) => ({ value: l.id as string, label: l.code as string }))}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      perms={{ count: p.has("erp.inventory.manage") || p.has("erp.inventory.adjust"), close: p.has("erp.inventory.adjust") || p.has("erp.inventory.approve") }}
    />
  );
}
