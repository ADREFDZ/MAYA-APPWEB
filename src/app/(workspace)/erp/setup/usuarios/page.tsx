import { BackLink } from "@/components/ui";
import { getTr } from "@/lib/i18n/server";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import AdminPage from "@/app/(workspace)/admin/usuarios/page";

/** Misma pantalla que /admin/usuarios, dentro del ERP (ADR-040: pantallas compartidas), con «Volver» a Configuración. */
export { generateMetadata } from "@/app/(workspace)/admin/usuarios/page";

export default async function UsuariosErpPage() {
  const tr = await getTr(ADMIN);
  return (
    <>
      <BackLink fallback="/erp/setup" fallbackLabel={tr("Configuración")} />
      <AdminPage />
    </>
  );
}
