import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { SUPPLIER_REQUEST_SELECT, type SupplierRequestRow } from "./shared";
import { SupplierRequestsView } from "./requests-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(ERP_PURCHASES))("Proveedores por WhatsApp") };
}

/**
 * Proveedores que escribieron por WhatsApp (ADR-080). Compras ve sus datos, el resumen del asistente y los archivos
 * que mandaron, y marca el seguimiento. No ve el resto de las conversaciones de WhatsApp.
 */
export default async function SupplierRequestsPage({ searchParams }: { searchParams: Promise<{ solicitud?: string }> }) {
  const tr = await getTr(ERP_PURCHASES);
  const [user, sp] = await Promise.all([getCurrentUser(), searchParams]);
  if (!user.permissions.has("erp.purchasing.manage")) redirect("/erp/purchases");
  const supabase = await createClient();
  // Las de Compras: el responsable asignado (o, si aún no se asigna, el sugerido) es del área de Compras.
  const { data: contacts } = await supabase.from("routing_contacts").select("id").eq("kind", "compras");
  const ids = (contacts ?? []).map((c) => c.id as string);
  const { data, error } = ids.length
    ? await supabase
        .from("whatsapp_requests")
        .select(SUPPLIER_REQUEST_SELECT)
        .eq("kind", "area")
        .or(`assigned_contact_id.in.(${ids.join(",")}),and(assigned_contact_id.is.null,suggested_contact_id.in.(${ids.join(",")}))`)
        .order("created_at", { ascending: false })
        .limit(500)
    : { data: [], error: null };
  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("Proveedores por WhatsApp")}
        description={tr("Proveedores que escribieron al WhatsApp de MAYA. El asistente reúne sus datos; Compras los contacta y marca el seguimiento.")}
      />
      {error && <Alert tone="danger">{tr("No se pudieron cargar las solicitudes. Si es la primera vez, falta correr la migración de proveedores por WhatsApp.")}</Alert>}
      <SupplierRequestsView initialRows={(data ?? []) as unknown as SupplierRequestRow[]} contactIds={ids} openId={sp.solicitud ?? null} />
    </div>
  );
}
