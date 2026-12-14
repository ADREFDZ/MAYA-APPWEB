"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Notice } from "@/components/ui";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { CRM_ACCOUNTS } from "@/lib/i18n/phrases/crm-accounts";
import { checkDuplicates, type DuplicateHit } from "@/lib/crm/duplicates";
import { DUPLICATE_KIND_LABEL, DUPLICATE_MATCH_LABEL, duplicateHref } from "@/lib/crm/duplicate-links";

/**
 * Aviso de posibles duplicados mientras se captura (no bloquea el guardado).
 * Revisa medio segundo después de que dejan de escribir el teléfono, correo o RFC.
 */
export function DuplicateHint({ phone, email, rfc, excludeId, className }: { phone?: string; email?: string; rfc?: string; excludeId?: string; className?: string }) {
  const tr = useTr(CRM_ACCOUNTS);
  const tl = useTrLoose(CRM_ACCOUNTS);
  const [hits, setHits] = useState<DuplicateHit[]>([]);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      const r = await checkDuplicates({ phone, email, rfc, excludeId });
      if (alive) setHits(r);
    }, 500);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [phone, email, rfc, excludeId]);

  if (!hits.length) return null;
  return (
    <Notice tone="warning" className={className} title={hits.length === 1 ? tr("Posible duplicado: ya existe un registro con estos datos") : tr("Posible duplicado: ya existen {n} registros con estos datos", { n: String(hits.length) })}>
      <ul className="mt-1 space-y-0.5">
        {hits.map((h) => {
          const href = duplicateHref(h);
          const text = `${tl(DUPLICATE_KIND_LABEL[h.kind])} «${h.label}»`;
          return (
            <li key={`${h.kind}-${h.id}`}>
              {href ? (
                <Link href={href} target="_blank" className="font-medium text-(--ink) underline-offset-2 hover:underline">
                  {text}
                </Link>
              ) : (
                <span className="font-medium text-(--ink)">{text}</span>
              )}
              <span> · {tl(DUPLICATE_MATCH_LABEL[h.matched_by])}</span>
              {h.owner_name && <span> · {tr("lo lleva {name}", { name: h.owner_name })}</span>}
            </li>
          );
        })}
      </ul>
      <p className="mt-1">{tr("Revisa antes de guardar. Si es otra persona o empresa, puedes continuar.")}</p>
    </Notice>
  );
}
