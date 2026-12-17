import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { MOVEMENT_SELECT, type MovementRow } from "../shared";
import { MovementsView } from "./movements-view";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Bitácora de movimientos") };
}

export default async function BitacoraPage() {
  const user = await getCurrentUser();
  if (!(user.permissions.has("erp.inventory.read") || user.permissions.has("erp.inventory.manage"))) redirect("/");

  const supabase = await createClient();
  const [moves, people] = await Promise.all([
    supabase.from("inventory_movements").select(MOVEMENT_SELECT).order("occurred_at", { ascending: false }).limit(500),
    supabase.rpc("crm_people"),
  ]);

  // Referencias de salidas («SAL-000001 · pedido 9001 · …»): enlace a la remisión y al pedido.
  const refs = ((moves.data ?? []) as unknown as MovementRow[]).map((m) => m.reference ?? "");
  const delFolios = [...new Set(refs.map((r) => r.match(/\b(SAL-\d+)\b/)?.[1]).filter(Boolean))] as string[];
  const orderFolios = [...new Set(refs.map((r) => r.match(/\bpedido (\d+)\b/i)?.[1]).filter(Boolean))] as string[];
  const [dels, ords] = await Promise.all([
    delFolios.length ? supabase.from("sales_deliveries").select("id, folio").in("folio", delFolios) : { data: [] },
    orderFolios.length ? supabase.from("sales_orders").select("id, folio").in("folio", orderFolios) : { data: [] },
  ]);
  const toMap = (d: { id: string; folio: string }[] | null) => Object.fromEntries((d ?? []).map((x) => [x.folio, x.id]));

  return (
    <MovementsView
      initialRows={(moves.data ?? []) as unknown as MovementRow[]}
      people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]))}
      deliveries={toMap(dels.data as { id: string; folio: string }[] | null)}
      orders={toMap(ords.data as { id: string; folio: string }[] | null)}
      loadError={!!moves.error}
    />
  );
}
