"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, ButtonLink, Field, PasswordInput } from "@/components/ui";
import { PASSWORD_RULES } from "@/lib/validation/profile";
import { changePassword, type ProfileFormState } from "./actions";
import { resetPassword } from "@/app/restablecer/actions";
import { OtpInput } from "@/components/security/otp-input";
import { useTr } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";

/**
 * Cambiar la contraseña (perfil) o restablecerla con el enlace del correo (`mode="reset"`, sin pedir la actual).
 * `needsCode`: tiene verificación en dos pasos; además de la contraseña actual se pide el código de su app.
 */
export function PasswordForm({
  submitLabel,
  needsCode = false,
  onDone,
  mode = "change",
}: {
  submitLabel?: string;
  needsCode?: boolean;
  onDone?: () => void;
  mode?: "change" | "reset";
}) {
  const tr = useTr(PROFILE);
  const reset = mode === "reset";
  const [state, action, pending] = useActionState<ProfileFormState, FormData>(reset ? resetPassword : changePassword, {});
  const [next, setNext] = useState("");
  const [code, setCode] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  // onDone llega como función nueva en cada render: se guarda en una ref para no repetir el efecto.
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
  const router = useRouter();
  const err = (k: string) => state.fieldErrors?.[k]?.[0];

  useEffect(() => {
    if (state.ok) {
      formRef.current?.reset();
      setNext("");
      setCode("");
      router.refresh();
      onDoneRef.current?.();
    }
    // Un código ya usado no sirve de nuevo: si algo falló, se limpia.
    if (state.error) setCode("");
  }, [state, router]);

  if (reset && state.ok) {
    return (
      <div className="space-y-5" role="status">
        <Alert tone="ok">{tr("Listo, tu contraseña nueva quedó guardada. Por seguridad cerramos tus sesiones en otros dispositivos.")}</Alert>
        <ButtonLink href="/" className="w-full">
          {tr("Entrar a MAYA")}
        </ButtonLink>
      </div>
    );
  }

  return (
    <form ref={formRef} action={action} className="space-y-4">
      {!reset && (
        <Field label={tr("Contraseña actual")} htmlFor="current" error={err("current")}>
          <PasswordInput id="current" name="current" autoComplete="current-password" required className="h-10" showLabel={tr("Mostrar contraseña")} hideLabel={tr("Ocultar contraseña")} />
        </Field>
      )}
      <div className={reset ? "space-y-4" : "grid gap-4 sm:grid-cols-2"}>
        <Field label={tr("Nueva contraseña")} htmlFor="next" error={err("next")}>
          <PasswordInput
            id="next"
            name="next"
            showLabel={tr("Mostrar contraseña")}
            hideLabel={tr("Ocultar contraseña")}
            autoComplete="new-password"
            required
            value={next}
            onChange={(e) => setNext(e.target.value)}
            className="h-10"
          />
        </Field>
        <Field label={tr("Confirmar nueva contraseña")} htmlFor="confirm" error={err("confirm")}>
          <PasswordInput id="confirm" name="confirm" autoComplete="new-password" required className="h-10" showLabel={tr("Mostrar contraseña")} hideLabel={tr("Ocultar contraseña")} />
        </Field>
      </div>

      <ul className="grid gap-1 text-xs sm:grid-cols-2" aria-label={tr("Requisitos de la contraseña")}>
        {PASSWORD_RULES.map((r) => {
          const ok = r.test(next);
          return (
            <li key={r.key} className={ok ? "text-ok" : "text-ink-muted"}>
              {ok ? "✓" : "○"} {r.label}
            </li>
          );
        })}
      </ul>

      {needsCode && !reset && (
        <div className="space-y-2 rounded-xl border border-(--border-card) bg-(--surface-subtle)/60 p-4">
          <p className="text-sm font-medium text-ink">{tr("Código de tu app de verificación")}</p>
          <p className="text-xs text-ink-muted">{tr("Para confirmar que eres tú, escribe el código de 6 dígitos que muestra tu app en este momento.")}</p>
          <input type="hidden" name="code" value={code} />
          <OtpInput label={tr("Código de 6 dígitos")} value={code} onChange={setCode} onComplete={() => undefined} disabled={pending} invalid={!!err("code")} />
        </div>
      )}

      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && !reset && <Alert tone="ok">{tr("Contraseña actualizada. Se cerraron las sesiones en otros dispositivos.")}</Alert>}
      <div className={reset ? undefined : "flex justify-end"}>
        <Button type="submit" className={reset ? "w-full" : undefined} disabled={pending || (needsCode && !reset && code.length !== 6)}>
          {pending ? tr("Guardando…") : (submitLabel ?? tr("Cambiar contraseña"))}
        </Button>
      </div>
    </form>
  );
}
