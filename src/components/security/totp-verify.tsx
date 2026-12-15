"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Field, Input } from "@/components/ui";
import { createBrowserClient } from "@/lib/supabase/browser";
import { useTr } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";

/** Paso 2 al entrar: el código de 6 dígitos de la app de verificación. */
export function TotpVerify() {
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

  const submit = () =>
    start(async () => {
      setError(null);
      if (!factorId) return void setError(tr("No encontramos tu dispositivo. Pide a administración que restablezca tu verificación."));
      const { error: e } = await createBrowserClient().auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
      if (e) {
        setCode("");
        return void setError(tr("Código incorrecto o vencido. Escribe el que aparece ahora en tu app."));
      }
      router.replace("/");
      router.refresh();
    });

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Field label={tr("Código de 6 dígitos")} htmlFor="mfa-code" hint={tr("Ábrelo en tu app de verificación (Google Authenticator u otra). Cambia cada 30 segundos.")}>
        <Input
          id="mfa-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          className="text-center text-xl tracking-[0.4em] tabular-nums"
        />
      </Field>
      {error && <Alert tone="danger">{error}</Alert>}
      <Button type="submit" className="w-full" disabled={pending || code.length !== 6}>
        {pending ? "…" : tr("Verificar")}
      </Button>
    </form>
  );
}
