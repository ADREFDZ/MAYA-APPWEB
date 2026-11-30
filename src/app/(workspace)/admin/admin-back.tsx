"use client";

import { usePathname } from "next/navigation";
import { BackLink } from "@/components/layout/back-link";

/** Regresa a donde venía la persona (p. ej. al ERP si entró desde Configuración); si llegó directo, al panel. */
export function AdminBack() {
  const pathname = usePathname();
  if (pathname === "/admin") return null;
  return <BackLink fallback="/admin" fallbackLabel="Administración" />;
}
