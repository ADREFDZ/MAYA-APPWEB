import { redirect } from "next/navigation";
import { Alert, ButtonLink, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { MOVEMENT_SELECT, type MovementRow } from "../shared";
import { MovementsView } from "./movements-view";

export const metadata = { title: "Bitácora de movimientos" };

export default async function BitacoraPage() {
  const user = await getCurrentUser();
  if (!(user.permissions.has("erp.inventory.read") || user.permissions.has("erp.inventory.manage"))) redirect("/");

  const supabase = await createClient();
  const [moves, people] = await Promise.all([
    supabase.from("inventory_movements").select(MOVEMENT_SELECT).order("occurred_at", { ascending: false }).limit(500),
    supabase.rpc("crm_people"),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="ERP · Inventario"
        title="Bitácora de movimientos"
        description="Cada entrada, salida, ajuste y cambio de lugar, con quién y cuándo. No se edita ni se borra: los errores se corrigen con un ajuste."
        actions={<ButtonLink href="/inventario" variant="secondary">Inventario por placa</ButtonLink>}
      />
      {moves.error && <Alert tone="danger">No se pudo cargar la bitácora. Intenta de nuevo.</Alert>}
      <MovementsView
        initialRows={(moves.data ?? []) as unknown as MovementRow[]}
        people={Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]))}
      />
    </div>
  );
}
