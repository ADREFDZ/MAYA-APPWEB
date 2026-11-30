"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { scopeHref } from "@/lib/space-routes";

/** Enlace dentro de una pantalla compartida: se queda en el espacio actual (ERP, CRM o Administración). */
export function ScopedLink({ href, ...props }: React.ComponentProps<typeof Link> & { href: string }) {
  const pathname = usePathname();
  return <Link href={scopeHref(href, pathname)} {...props} />;
}
