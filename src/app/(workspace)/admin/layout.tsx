import { AdminBack } from "./admin-back";

/** Las secciones de administración muestran «← Administración» para volver al panel. */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AdminBack />
      {children}
    </>
  );
}
