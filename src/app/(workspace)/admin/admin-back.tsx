"use client";

import { usePathname } from "next/navigation";
import { BackLink } from "@/components/ui";
import { useTr } from "@/lib/i18n/client";
import { ADMIN } from "@/lib/i18n/phrases/admin";

/** Regresa a donde venía la persona (p. ej. al ERP si entró desde Configuración); si llegó directo, al panel. */
export function AdminBack() {
  const tr = useTr(ADMIN);
  const pathname = usePathname();
  if (pathname === "/admin") return null;
  return <BackLink fallback="/admin" fallbackLabel={tr("Administración")} />;
}
