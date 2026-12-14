import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { canManageBills } from "../../shared";
import { BillEditor } from "../bill-editor";
import { loadBillEditorData } from "../editor-data";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

export const metadata = { title: "Nueva factura de flete" };

export default async function NuevaFacturaPage({ searchParams }: { searchParams: Promise<{ sipl?: string }> }) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  if (!canManageBills(user.permissions)) redirect("/erp/purchases/gastos");
  const data = await loadBillEditorData(await createClient());
  return <BillEditor bill={null} lines={[]} data={data} canManage presetSipl={sp.sipl && /^[0-9a-f-]{36}$/.test(sp.sipl) ? sp.sipl : null} people={{}} />;
}
