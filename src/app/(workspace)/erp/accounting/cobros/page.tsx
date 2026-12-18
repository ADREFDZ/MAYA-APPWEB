import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { todayMx } from "@/lib/tasks";
import { normalizeReceipt, type Receipt } from "@/lib/erp/receipts";
import { canManageReceipts, canReadReceipts } from "./shared";
import { ReceiptsView } from "./receipts-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Cobros") };
}

/** Finanzas → Cobros (ADR-131): todo el dinero que entra de clientes y a qué facturas o pedidos se aplicó. */
export default async function CobrosPage({ searchParams }: { searchParams: Promise<{ filtro?: string }> }) {
  const user = await getCurrentUser();
  if (!canReadReceipts(user.permissions)) redirect("/erp");
  const { filtro } = await searchParams;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_receipts", { p_id: null });
  return (
    <ReceiptsView
      initialRows={((data ?? []) as Receipt[]).map(normalizeReceipt)}
      params={{ filtro }}
      today={todayMx()}
      canCreate={canManageReceipts(user.permissions)}
      loadError={!!error}
    />
  );
}
