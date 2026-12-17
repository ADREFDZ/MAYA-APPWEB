"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTr } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";
import { createBrowserClient } from "@/lib/supabase/browser";
import { OtpInput } from "./otp-input";

/** Paso 2 al entrar: el código de la app. Se verifica solo al escribir el sexto dígito. */
export function TotpVerify({ firstName, next = "/" }: { firstName: string; next?: string }) {
  const tr = useTr(PROFILE);
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    void createBrowserClient()
      .auth.mfa.listFactors()
      .then(({ data }) => setFactorId(data?.totp.find((f) => f.status === "verified")?.id ?? null));
  }, []);

  const verify = (value: string) =>
    start(async () => {
      setError(null);
      if (!factorId) return void setError(tr("No encontramos tu dispositivo. Pide a administración que restablezca tu verificación."));
      const { error: e } = await createBrowserClient().auth.mfa.challengeAndVerify({ factorId, code: value });
      if (e) {
        setCode("");
        return void setError(tr("Código incorrecto o vencido. Escribe el que aparece ahora en tu app."));
      }
      router.replace(next);
      router.refresh();
    });

  return (
    <div className="space-y-6" style={{ animation: "maya-fade-up 240ms ease-out" }}>
      <div>
        {firstName && <p className="type-data text-ink-muted">{tr("Hola, {name}", { name: firstName })}</p>}
        <h1 className="mt-1 text-title">{tr("Escribe el código de tu app")}</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">{tr("Son 6 dígitos y cambian cada 30 segundos. Puedes pegarlo.")}</p>
      </div>
      <OtpInput label={tr("Código de 6 dígitos")} value={code} onChange={setCode} onComplete={verify} disabled={pending} invalid={!!error} autoFocus />
      <p className={error ? "text-sm text-danger" : "flex items-center gap-2 text-xs text-ink-muted"} role={error ? "alert" : undefined}>
        {error ?? (pending ? tr("Verificando…") : tr("Se verifica solo al escribir el sexto dígito."))}
      </p>
    </div>
  );
}
