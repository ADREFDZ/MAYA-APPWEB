import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { loadEditorData } from "../editor-data";
import { PoEditor } from "../po-editor";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Nueva orden de compra") };
}

export default async function NuevaOcPage() {
  const user = await getCurrentUser();
  if (!user.permissions.has("erp.purchasing.manage")) redirect("/erp/purchases/ordenes");
  const supabase = await createClient();
  const data = await loadEditorData(supabase);
  return <PoEditor po={null} lines={[]} data={data} />;
}
