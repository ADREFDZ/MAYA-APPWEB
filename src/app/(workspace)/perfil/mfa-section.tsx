"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { Button, buttonClasses, useConfirm, useToast } from "@/components/ui";
import { createBrowserClient } from "@/lib/supabase/browser";
import { useTr } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";
import { dateFormat } from "@/lib/i18n/format";

type Factor = { id: string; friendly_name?: string; created_at: string };
const dayFmt = dateFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "America/Mexico_City" });

/** Mi perfil → Seguridad: dispositivos de la verificación en dos pasos. */
export function MfaSection() {
  const tr = useTr(PROFILE);
  const toast = useToast();
  const confirm = useConfirm();
  const [factors, setFactors] = useState<Factor[] | null>(null);
  const [pending, start] = useTransition();

  const load = () =>
    void createBrowserClient()
      .auth.mfa.listFactors()
      .then(({ data }) => setFactors((data?.totp ?? []).filter((f) => f.status === "verified") as Factor[]));
  useEffect(load, []);

  const remove = async (f: Factor) => {
    const ok = await confirm({ title: tr("¿Quitar este dispositivo?"), body: tr("Ya no podrás entrar con los códigos de ese celular."), confirmLabel: tr("Quitar"), tone: "warning" });
    if (!ok) return;
    start(async () => {
      const { error } = await createBrowserClient().auth.mfa.unenroll({ factorId: f.id });
      if (error) return void toast.error(tr("No se pudo quitar. Intenta de nuevo."));
      load();
    });
  };

  if (factors === null) return <p className="text-sm text-ink-muted">{tr("Cargando…")}</p>;
  return (
    <div className="space-y-3 text-sm">
      {factors.length === 0 ? (
        <p className="text-ink-muted">{tr("Aún no la activas. Se te pedirá al cambiar tu contraseña temporal.")}</p>
      ) : (
        <ul className="divide-y divide-(--border-card) rounded-xl border border-card-border">
          {factors.map((f, i) => (
            <li key={f.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="text-ink">
                {tr("Dispositivo {n}", { n: String(i + 1) })} <span className="text-xs text-ink-muted">· {tr("desde el {date}", { date: dayFmt.format(new Date(f.created_at)) })}</span>
              </span>
              {/* Es obligatoria: siempre debe quedar al menos un dispositivo. */}
              {factors.length > 1 && (
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => void remove(f)}>
                  {tr("Quitar")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {factors.length > 0 && factors.length < 3 && (
        <Link href="/seguridad/activar?otro=1" className={buttonClasses({ variant: "secondary", size: "sm" })}>
          {tr("Agregar otro dispositivo")}
        </Link>
      )}
    </div>
  );
}
