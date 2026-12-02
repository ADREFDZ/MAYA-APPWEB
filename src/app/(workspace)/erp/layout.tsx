import { redirect } from "next/navigation";
import { ERP_ENABLED } from "@/config/features";

/** Con el ERP apagado (NEXT_PUBLIC_ERP_ENABLED=false) ninguna ruta del ERP se abre: regresa al Inicio. */
export default function ErpLayout({ children }: { children: React.ReactNode }) {
  if (!ERP_ENABLED) redirect("/");
  return children;
}
