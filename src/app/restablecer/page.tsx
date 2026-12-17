import Link from "next/link";
import { getCurrentUser } from "@/lib/session";
import { getLocale, getTr } from "@/lib/i18n/server";
import { I18nProvider } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";
import { AuthCard } from "@/components/security/auth-card";
import { Alert, ButtonLink } from "@/components/ui";
import { PasswordForm } from "@/app/(workspace)/perfil/password-form";
import { recoveryAllowed } from "./actions";

export async function generateMetadata() {
  return { title: (await getTr(PROFILE))("Contraseña nueva") };
}

/** Paso 2 de «¿Olvidaste tu contraseña?»: llega desde el enlace del correo (y, si aplica, tras el código de su app). */
export default async function RestablecerPage() {
  const [user, allowed, locale, tr] = await Promise.all([getCurrentUser(), recoveryAllowed(), getLocale(), getTr(PROFILE)]);
  const first = user.fullName.split(" ")[0] ?? "";

  return (
    <I18nProvider locale={locale}>
      <AuthCard side={{ eyebrow: tr("Recuperar contraseña"), title: tr("Crea una contraseña nueva para tu cuenta.") }}>
        <div className="mx-auto w-full max-w-sm space-y-6" style={{ animation: "maya-fade-up 240ms ease-out" }}>
          <div>
            {first && <p className="type-data text-ink-muted">{tr("Hola, {name}", { name: first })}</p>}
            <h1 className="mt-1 text-title">{tr("Contraseña nueva")}</h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">{tr("Al guardarla cerramos tus sesiones en otros dispositivos.")}</p>
          </div>
          {allowed ? (
            <PasswordForm mode="reset" submitLabel={tr("Guardar contraseña")} />
          ) : (
            <div className="space-y-5">
              <Alert tone="warning">{tr("El enlace ya se usó o venció. Pide uno nuevo.")}</Alert>
              <ButtonLink href="/login/recuperar" className="w-full">
                {tr("Pedir otro enlace")}
              </ButtonLink>
              <Link href="/" className="inline-flex text-sm text-ink-muted underline-offset-2 hover:text-ink hover:underline">
                {tr("Ir a MAYA")}
              </Link>
            </div>
          )}
        </div>
      </AuthCard>
    </I18nProvider>
  );
}
