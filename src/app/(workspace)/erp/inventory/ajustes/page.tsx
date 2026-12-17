import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { ADJUSTMENT_SELECT, type AdjustmentRow } from "../shared";
import { AdjustmentsView } from "./adjustments-view";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Ajustes de inventario") };
}

/** Ajustes de inventario (Inventory Adjustments de SPS): Almacén propone, Dirección u Operaciones aprueba (ADR-035). */
export default async function AjustesPage() {
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!["erp.inventory.read", "erp.inventory.manage", "erp.inventory.adjust", "erp.inventory.approve"].some((x) => p.has(x))) redirect("/");

  const supabase = await createClient();
  const [adjs, people] = await Promise.all([
    supabase.from("inventory_adjustments").select(ADJUSTMENT_SELECT).order("requested_at", { ascending: false }).limit(1000),
    supabase.rpc("crm_people"),
  ]);

  return (
    <AdjustmentsView
      initialRows={(adjs.data ?? []) as unknown as AdjustmentRow[]}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
      userId={user.id}
      canApprove={p.has("erp.inventory.approve")}
      perms={{ userId: user.id, hold: p.has("erp.holds.manage"), releaseAny: p.has("erp.holds.release_any"), adjust: p.has("erp.inventory.adjust"), approve: p.has("erp.inventory.approve") }}
      loadError={!!adjs.error}
    />
  );
}
