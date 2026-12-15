"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, buttonClasses, cn, useToast } from "@/components/ui";
import { useTr } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";
import { createBrowserClient } from "@/lib/supabase/browser";
import { OtpInput } from "./otp-input";

const APPS = ["Google Authenticator", "Microsoft Authenticator", "1Password"];
type Step = 1 | 2 | 3 | "done";

/**
 * Activar la verificación en dos pasos en 3 pasos: instalar la app, escanear (o en celular, abrir la app
 * con un toque) y confirmar con el primer código. `deviceName` + fecha: Supabase pide un nombre distinto por dispositivo.
 */
export function TotpEnroll({ deviceName, firstName, another }: { deviceName: string; firstName: string; another: boolean }) {
  const tr = useTr(PROFILE);
  const router = useRouter();
  const toast = useToast();
  const [step, setStep] = useState<Step>(another ? 2 : 1);
  const [setup, setSetup] = useState<{ id: string; qr: string; secret: string; uri: string } | null>(null);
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
      const { data, error: e } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        // Nombre que se ve en la app de códigos: siempre «MAYA», sin importar la dirección del sitio.
        issuer: "MAYA",
        friendlyName: `${deviceName} ${new Date().toISOString().slice(0, 16)}`,
      });
      if (e || !data) return void setError(tr("No se pudo preparar la verificación. Recarga la página para intentarlo de nuevo."));
      setSetup({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret, uri: data.totp.uri });
    })();
  }, [deviceName, tr]);

  const confirm = (value: string) =>
    start(async () => {
      setError(null);
      if (!setup) return;
      const { error: e } = await createBrowserClient().auth.mfa.challengeAndVerify({ factorId: setup.id, code: value });
      if (e) {
        setCode("");
        return void setError(tr("Código incorrecto o vencido. Escribe el que aparece ahora en tu app."));
      }
      setStep("done");
    });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(setup?.secret ?? "");
      toast.ok(tr("Clave copiada"));
    } catch {
      toast.error(tr("No se pudo copiar. Selecciónala y cópiala a mano."));
    }
  };
  const grouped = (setup?.secret ?? "").replace(/(.{4})/g, "$1 ").trim();

  if (step === "done") {
    return (
      <div className="space-y-5 text-center md:text-left" style={{ animation: "maya-fade-up 240ms ease-out" }}>
        <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-(--maya-status-ok) text-white md:mx-0" style={{ animation: "maya-pop 260ms ease-out" }}>
          <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m5 12 5 5 9-10" strokeDasharray="16" style={{ animation: "maya-draw 400ms 120ms ease-out both" }} />
          </svg>
        </span>
        <div>
          <h1 className="text-title">{firstName ? tr("¡Listo, {name}!", { name: firstName }) : tr("¡Listo!")}</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            {another ? tr("Ya puedes entrar con cualquiera de tus dispositivos.") : tr("Tu cuenta ya está protegida. Te recomendamos agregar un segundo dispositivo por si pierdes tu celular.")}
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            className="sm:flex-1"
            onClick={() => {
              router.replace(another ? "/perfil#verificacion" : "/");
              router.refresh();
            }}
          >
            {another ? tr("Volver a mi perfil") : tr("Entrar a MAYA")}
          </Button>
          {!another && (
            <a href="/seguridad/activar?otro=1" className={buttonClasses({ variant: "secondary" })}>
              {tr("Agregar otro dispositivo")}
            </a>
          )}
        </div>
      </div>
    );
  }

  const STEPS = [tr("Instala la app"), tr("Escanea el código"), tr("Confirma")];
  return (
    <div className="space-y-7">
      <ol className="grid grid-cols-3 gap-2" aria-label={tr("Pasos")}>
        {STEPS.map((label, i) => {
          const n = i + 1;
          const on = typeof step === "number" && n <= step;
          return (
            <li key={label} aria-current={step === n ? "step" : undefined}>
              <span className={cn("block h-1 rounded-full transition-colors duration-300", on ? "bg-(--maya-neutral-black)" : "bg-(--border-card)")} />
              <span className={cn("mt-2 block text-[11px]", step === n ? "font-semibold text-ink" : "text-ink-muted")}>
                {n} · {label}
              </span>
            </li>
          );
        })}
      </ol>

      <div key={String(step)} className="space-y-6" style={{ animation: "maya-fade-up 240ms ease-out" }}>
        {step === 1 && (
          <>
            <div>
              <h1 className="text-title">{tr("Activa la verificación en dos pasos")}</h1>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                {tr("Instala en tu celular una app de códigos. Es gratis y solo la configuras una vez.")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {APPS.map((a) => (
                <span key={a} className="rounded-full border border-(--border-card) bg-white px-3.5 py-1.5 text-sm text-ink">
                  {a}
                </span>
              ))}
            </div>
            <p className="text-xs text-ink-muted">{tr("Búscala en la App Store o Google Play. Si ya tienes una, sigue.")}</p>
            <div className="flex justify-end">
              <Button onClick={() => setStep(2)}>{tr("Ya tengo la app · Continuar →")}</Button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div>
              <h1 className="text-title">
                <span className="md:hidden">{tr("Agrega MAYA a tu app de códigos")}</span>
                <span className="hidden md:inline">{tr("Escanea este código con tu app")}</span>
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                <span className="md:hidden">{tr("Desde el celular no hace falta escanear: un toque y listo.")}</span>
                <span className="hidden md:inline">{tr("Abre tu app de códigos, toca «+» y apunta la cámara al código.")}</span>
              </p>
            </div>

            {/* Celular: abre la app directamente (no puedes escanear tu propia pantalla). */}
            {setup && (
              <a href={setup.uri} className={cn(buttonClasses({ size: "lg" }), "w-full md:hidden")}>
                {tr("Abrir en mi app de códigos")}
              </a>
            )}

            <div className="flex flex-col gap-5 rounded-2xl border border-(--border-card) bg-white p-5 sm:flex-row sm:items-center">
              <div className="hidden shrink-0 justify-center md:flex">
                {/* eslint-disable-next-line @next/next/no-img-element -- QR en data URL generado por Supabase */}
                {setup ? <img src={setup.qr} alt={tr("Código QR para la app de códigos")} className="size-40" /> : <div className="size-40 animate-pulse rounded-xl bg-(--surface-subtle)" />}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-sm font-medium text-ink">
                  <span className="hidden md:inline">{tr("¿No puedes escanear?")} </span>
                  {tr("Escribe esta clave en la app:")}
                </p>
                <div className="flex items-center justify-between gap-2 rounded-xl bg-(--surface-subtle) px-3 py-2">
                  <span className="min-w-0 select-all break-all font-mono text-xs text-ink">{grouped || "…"}</span>
                  <Button size="sm" variant="secondary" disabled={!setup} onClick={() => void copy()}>
                    {tr("Copiar")}
                  </Button>
                </div>
              </div>
            </div>

            {error && <p className="text-sm text-danger" role="alert">{error}</p>}
            <div className="flex justify-between gap-3">
              {!another ? (
                <Button variant="secondary" onClick={() => setStep(1)}>
                  {tr("← Atrás")}
                </Button>
              ) : (
                <span />
              )}
              <Button disabled={!setup} onClick={() => setStep(3)}>
                {tr("Listo · Continuar →")}
              </Button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <div>
              <h1 className="text-title">{tr("Escribe el código que te muestra")}</h1>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">{tr("Busca MAYA en tu app. Son 6 dígitos y cambian cada 30 segundos.")}</p>
            </div>
            <OtpInput label={tr("Código de 6 dígitos")} value={code} onChange={setCode} onComplete={confirm} disabled={pending} invalid={!!error} autoFocus />
            <p className={error ? "text-sm text-danger" : "text-xs text-ink-muted"} role={error ? "alert" : undefined}>
              {error ?? (pending ? tr("Verificando…") : tr("Se verifica solo al escribir el sexto dígito."))}
            </p>
            <div>
              <Button variant="secondary" onClick={() => { setError(null); setCode(""); setStep(2); }}>
                {tr("← Atrás")}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
