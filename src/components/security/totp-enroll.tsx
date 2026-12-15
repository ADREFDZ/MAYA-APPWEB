"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Field, Input } from "@/components/ui";
import { createBrowserClient } from "@/lib/supabase/browser";
import { useTr } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";

/**
 * Activar la verificación en dos pasos: QR para la app de códigos y confirmación con el primer código.
 * `deviceName` + fecha: Supabase pide un nombre distinto por dispositivo.
 */
export function TotpEnroll({ deviceName, doneHref }: { deviceName: string; doneHref: string }) {
  const tr = useTr(PROFILE);
  const router = useRouter();
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const supabase = createBrowserClient();
      // Intentos anteriores sin terminar: se quitan para empezar limpio.
      const { data: list } = await supabase.auth.mfa.listFactors();
      for (const f of list?.all ?? []) if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
      const { data, error: e } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `${deviceName} ${new Date().toISOString().slice(0, 16)}` });
      if (e || !data) return void setError(tr("No se pudo preparar la verificación. Recarga la página para intentarlo de nuevo."));
      setFactorId(data.id);
      setQr(data.totp.qr_code);
      setSecret(data.totp.secret);
    })();
  }, [deviceName, tr]);

  const confirm = () =>
    start(async () => {
      setError(null);
      if (!factorId) return;
      const { error: e } = await createBrowserClient().auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
      if (e) {
        setCode("");
        return void setError(tr("Código incorrecto o vencido. Escribe el que aparece ahora en tu app."));
      }
      router.replace(doneHref);
      router.refresh();
    });

  return (
    <div className="space-y-5">
      <ol className="space-y-2 text-sm text-ink">
        <li>{tr("1. Instala en tu celular una app de verificación: Google Authenticator, Microsoft Authenticator o 1Password.")}</li>
        <li>{tr("2. En la app, toca «+» y escanea este código.")}</li>
        <li>{tr("3. Escribe abajo el código de 6 dígitos que te muestra.")}</li>
      </ol>
      <div className="flex justify-center rounded-2xl border border-card-border bg-white p-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- QR en data URL generado por Supabase */}
        {qr ? <img src={qr} alt={tr("Código QR para la app de verificación")} className="size-48" /> : <div className="size-48 animate-pulse rounded-xl bg-(--surface-subtle)" />}
      </div>
      {secret && (
        <details className="text-xs text-ink-muted">
          <summary className="cursor-pointer">{tr("¿No puedes escanear? Escribe esta clave en la app")}</summary>
          <p className="mt-2 select-all break-all font-mono text-ink">{secret}</p>
        </details>
      )}
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          confirm();
        }}
      >
        <Field label={tr("Código de 6 dígitos")} htmlFor="mfa-new-code">
          <Input
            id="mfa-new-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            className="text-center text-xl tracking-[0.4em] tabular-nums"
          />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button type="submit" className="w-full" disabled={pending || !factorId || code.length !== 6}>
          {pending ? "…" : tr("Activar")}
        </Button>
      </form>
    </div>
  );
}
