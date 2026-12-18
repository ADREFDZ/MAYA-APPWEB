import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { canManageBanks, canReadBanks, type BankOverview, type StatementSummary } from "../shared";
import { AccountView, type MovementRow } from "./account-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Cuenta bancaria") };
}

/** Una cuenta: sus estados de cuenta por mes (cargar el PDF y conciliar) y los movimientos propios del banco. */
export default async function BancoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  if (!canReadBanks(user.permissions)) redirect("/erp");
  const supabase = await createClient();
  const [ov, st, mv, gl] = await Promise.all([
    supabase.rpc("erp_banks_overview"),
    supabase.rpc("erp_bank_statements", { p_account: id }),
    supabase.from("bank_movements").select("id, folio, moved_on, kind, direction, amount, description, reference, ledger_account, status, void_reason").eq("bank_account_id", id).order("moved_on", { ascending: false }).order("folio", { ascending: false }).limit(500),
    supabase.from("acc_accounts").select("code, name").eq("accepts_entries", true).eq("is_active", true).order("code").limit(2000),
  ]);
  const accounts = ((ov.data ?? []) as BankOverview[]).map((a) => ({ ...a, book: Number(a.book), pending_lines: Number(a.pending_lines) }));
  const account = accounts.find((a) => a.id === id);
  if (!account) notFound();
  return (
    <AccountView
      account={account}
      accounts={accounts.filter((a) => a.kind === "banco")}
      statements={((st.data ?? []) as StatementSummary[]).map((s) => ({ ...s, opening: Number(s.opening), deposits: Number(s.deposits), charges: Number(s.charges), closing: Number(s.closing), lines: Number(s.lines), unmatched: Number(s.unmatched) }))}
      movements={((mv.data ?? []) as MovementRow[]).map((m) => ({ ...m, amount: Number(m.amount) }))}
      ledger={(gl.data ?? []) as { code: string; name: string }[]}
      canManage={canManageBanks(user.permissions)}
    />
  );
}
