import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { canManageBanks, canReadBanks, normalizeStatement, type StatementDetail } from "../../shared";
import { StatementView } from "./statement-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Conciliación bancaria") };
}

/** Conciliación de un mes: cada movimiento del banco contra los libros, el tránsito y el cuadre para cerrar. */
export default async function ConciliacionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  if (!canReadBanks(user.permissions)) redirect("/erp");
  const supabase = await createClient();
  const [st, gl] = await Promise.all([
    supabase.rpc("erp_bank_statement", { p_statement: id }),
    supabase.from("acc_accounts").select("code, name").eq("accepts_entries", true).eq("is_active", true).order("code").limit(2000),
  ]);
  if (!st.data) notFound();
  return (
    <StatementView
      initial={normalizeStatement(st.data as StatementDetail)}
      ledger={(gl.data ?? []) as { code: string; name: string }[]}
      canManage={canManageBanks(user.permissions)}
      canReopen={user.permissions.has("finance.accounting.reopen")}
    />
  );
}
