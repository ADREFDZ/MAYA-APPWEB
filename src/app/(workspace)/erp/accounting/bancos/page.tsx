import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { canManageBanks, canReadBanks, type BankOverview } from "./shared";
import { BanksOverview } from "./banks-overview";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Bancos") };
}

/** Finanzas → Bancos (ADR-133): saldo en libros de cada cuenta y la conciliación del mes contra el estado de cuenta. */
export default async function BancosPage() {
  const user = await getCurrentUser();
  if (!canReadBanks(user.permissions)) redirect("/erp");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erp_banks_overview");
  return (
    <BanksOverview
      initial={((data ?? []) as BankOverview[]).map((a) => ({ ...a, book: Number(a.book), pending_lines: Number(a.pending_lines) }))}
      canManage={canManageBanks(user.permissions)}
      canConfigure={user.permissions.has("erp.config.manage") || user.permissions.has("admin.config.manage") || user.permissions.has("finance.payables.manage")}
      loadError={!!error}
    />
  );
}
