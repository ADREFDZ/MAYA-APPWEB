"use client";

import { usePathname, useRouter } from "next/navigation";
import { scopeHref } from "@/lib/space-routes";
import { useEffect, useState } from "react";
import { Button, cn } from "@/components/ui";
import { previousPath } from "@/lib/nav-history";

/**
 * «Volver»: regresa a la pantalla de donde vino la persona (como el botón atrás del navegador). Solo si llegó
 * directo (enlace pegado, pestaña nueva) usa `fallback`, con su nombre.
 */
export function BackLink({ fallback, fallbackLabel, className }: { fallback: string; fallbackLabel: string; className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  fallback = scopeHref(fallback, pathname);
  const [hasPrev, setHasPrev] = useState(false);
  useEffect(() => setHasPrev(previousPath() !== null), []);
  return (
    <button
      type="button"
      onClick={() => (previousPath() ? router.back() : router.push(fallback))}
      className={cn("group mb-3 inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)", className)}
    >
      <span className="transition-transform group-hover:-translate-x-0.5">←</span> {hasPrev ? "Volver" : fallbackLabel}
    </button>
  );
}

/** Botón «Cancelar» o «Volver» de un formulario: regresa a donde venía la persona; si llegó directo, a `fallback`. */
export function BackButton({ fallback, children }: { fallback: string; children: React.ReactNode }) {
  const router = useRouter();
  fallback = scopeHref(fallback, usePathname());
  return (
    <Button type="button" variant="ghost" onClick={() => (previousPath() ? router.back() : router.push(fallback))}>
      {children}
    </Button>
  );
}
