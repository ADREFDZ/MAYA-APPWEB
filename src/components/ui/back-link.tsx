"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { scopeHref } from "@/lib/space-routes";
import { previousPath } from "@/lib/nav-history";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";
import { Button } from "./button";
import { cn } from "./cn";

/**
 * «Volver»: regresa a la pantalla de donde vino la persona (como el botón atrás del navegador, conservando filtros
 * y página). Si llegó directo (enlace pegado, pestaña nueva), va a `fallback` y dice su nombre («← Cuentas»).
 * `fallback` se ajusta al espacio (una ficha del ERP abierta desde el CRM vuelve al CRM). Lo usa PageHeader con `back`.
 */
export function BackLink({ fallback, fallbackLabel, className }: { fallback: string; fallbackLabel: string; className?: string }) {
  const tr = useTr(UI);
  const router = useRouter();
  const pathname = usePathname();
  const target = scopeHref(fallback, pathname);
  const [hasPrev, setHasPrev] = useState(false);
  useEffect(() => setHasPrev(previousPath() !== null), []);
  return (
    <button
      type="button"
      onClick={() => (previousPath() ? router.back() : router.push(target))}
      className={cn("group -ml-2 mb-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink) print:hidden", className)}
    >
      <span aria-hidden className="transition-transform group-hover:-translate-x-0.5">←</span> {hasPrev ? tr("Volver") : fallbackLabel}
    </button>
  );
}

/** Botón «Cancelar» o «Volver» de un formulario: regresa a donde venía la persona; si llegó directo, a `fallback`. */
export function BackButton({ fallback, children }: { fallback: string; children: React.ReactNode }) {
  const router = useRouter();
  const target = scopeHref(fallback, usePathname());
  return (
    <Button type="button" variant="ghost" onClick={() => (previousPath() ? router.back() : router.push(target))}>
      {children}
    </Button>
  );
}
