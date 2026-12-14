import { AdminBack } from "./admin-back";
import { getTr } from "@/lib/i18n/server";
import { ADMIN } from "@/lib/i18n/phrases/admin";

/** Las secciones de administración muestran «← Administración» para volver al panel. */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AdminBack />
      {children}
    </>
  );
}
