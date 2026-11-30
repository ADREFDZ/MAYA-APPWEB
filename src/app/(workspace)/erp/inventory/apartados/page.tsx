import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { HOLD_SELECT, type HoldRow } from "../shared";
import { HoldsView } from "./holds-view";

export const metadata = { title: "Apartados" };

/** Apartados (Holds de SPS): placas apartadas para un cliente. No vencen; se liberan a mano (ADR-035). */
export default async function ApartadosPage() {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const p = user.permissions;
  if (!(p.has("erp.inventory.read") || p.has("erp.inventory.manage") || p.has("erp.holds.manage"))) redirect("/");
  const en = locale === "en";

  const supabase = await createClient();
  const [holds, people] = await Promise.all([
    supabase.from("stock_holds").select(HOLD_SELECT).order("created_at", { ascending: false }).limit(1000),
    supabase.rpc("crm_people"),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader title={en ? "Holds" : "Apartados"} />
      {holds.error && <Alert tone="danger">No se pudieron cargar los apartados. Intenta de nuevo.</Alert>}
      <HoldsView
        initialRows={(holds.data ?? []) as unknown as HoldRow[]}
        people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))}
        userId={user.id}
        canHold={p.has("erp.holds.manage")}
        releaseAny={p.has("erp.holds.release_any")}
      />
    </div>
  );
}
