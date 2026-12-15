"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Field, Input } from "@/components/ui";
import { PASSWORD_RULES } from "@/lib/validation/profile";
import { changePassword, type ProfileFormState } from "./actions";
import { OtpInput } from "@/components/security/otp-input";
import { useTr } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";

/** `needsCode`: tiene verificación en dos pasos; además de la contraseña actual se pide el código de su app. */
export function PasswordForm({ submitLabel, needsCode = false, onDone }: { submitLabel?: string; needsCode?: boolean; onDone?: () => void }) {
  const tr = useTr(PROFILE);
  const [state, action, pending] = useActionState<ProfileFormState, FormData>(changePassword, {});
  const [next, setNext] = useState("");
  const [show, setShow] = useState(false);
  const [code, setCode] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const err = (k: string) => state.fieldErrors?.[k]?.[0];

  useEffect(() => {
    if (state.ok) {
      formRef.current?.reset();
      setNext("");
      setCode("");
      router.refresh();
      onDone?.();
    }
    // Un código ya usado no sirve de nuevo: si algo falló, se limpia.
    if (state.error) setCode("");
  }, [state, router]);

  return (
    <form ref={formRef} action={action} className="space-y-4">
      <Field label={tr("Contraseña actual")} htmlFor="current" error={err("current")}>
        <Input id="current" name="current" type={show ? "text" : "password"} autoComplete="current-password" required className="h-10" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Nueva contraseña")} htmlFor="next" error={err("next")}>
          <Input
            id="next"
            name="next"
            type={show ? "text" : "password"}
            autoComplete="new-password"
            required
            value={next}
            onChange={(e) => setNext(e.target.value)}
            className="h-10"
          />
        </Field>
        <Field label={tr("Confirmar nueva contraseña")} htmlFor="confirm" error={err("confirm")}>
          <Input id="confirm" name="confirm" type={show ? "text" : "password"} autoComplete="new-password" required className="h-10" />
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

      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink-muted">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} className="size-4 accent-(--maya-neutral-black)" />
        {tr("Mostrar contraseñas")}
      </label>

      {needsCode && (
        <div className="space-y-2 rounded-xl border border-(--border-card) bg-(--surface-subtle)/60 p-4">
          <p className="text-sm font-medium text-ink">{tr("Código de tu app de verificación")}</p>
          <p className="text-xs text-ink-muted">{tr("Para confirmar que eres tú, escribe el código de 6 dígitos que muestra tu app en este momento.")}</p>
          <input type="hidden" name="code" value={code} />
          <OtpInput label={tr("Código de 6 dígitos")} value={code} onChange={setCode} onComplete={() => undefined} disabled={pending} invalid={!!err("code")} />
        </div>
      )}

      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && <Alert tone="ok">{tr("Contraseña actualizada. Se cerraron las sesiones en otros dispositivos.")}</Alert>}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending || (needsCode && code.length !== 6)}>
          {pending ? tr("Guardando…") : (submitLabel ?? tr("Cambiar contraseña"))}
        </Button>
      </div>
    </form>
  );
}
