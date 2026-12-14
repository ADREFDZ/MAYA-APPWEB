import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { BILL_LINE_SELECT, BILL_READ_PERMS, BILL_SELECT, canManageBills, type BillLine, type BillRow } from "../../shared";
import { BillEditor } from "../bill-editor";
import { loadBillEditorData } from "../editor-data";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Factura de flete") };
}

export default async function FacturaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  if (!BILL_READ_PERMS.some((x) => user.permissions.has(x))) redirect("/");
  const supabase = await createClient();
  const [bill, lines, data, people] = await Promise.all([
    supabase.from("vendor_bills").select(BILL_SELECT).eq("id", id).maybeSingle(),
    supabase.from("vendor_bill_lines").select(BILL_LINE_SELECT).eq("bill_id", id).order("position"),
    loadBillEditorData(supabase),
    supabase.rpc("crm_people"),
  ]);
  if (!bill.data) notFound();
  return (
    <BillEditor
      key={(bill.data as unknown as BillRow).updated_at}
      bill={bill.data as unknown as BillRow}
      lines={(lines.data ?? []) as BillLine[]}
      data={data}
      canManage={canManageBills(user.permissions)}
      presetSipl={null}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
    />
  );
}
