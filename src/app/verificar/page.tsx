import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { needsMfaCode } from "@/lib/mfa";
import { getLocale, getTr } from "@/lib/i18n/server";
import { I18nProvider } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";
import { AuthCard } from "@/components/security/auth-card";
import { TotpVerify } from "@/components/security/totp-verify";

export async function generateMetadata() {
  return { title: (await getTr(PROFILE))("Verificación") };
}

/** Paso 2 al entrar: código de la app de verificación. */
export default async function VerificarPage() {
  const [user, locale, tr] = await Promise.all([getCurrentUser(), getLocale(), getTr(PROFILE)]);
  if (!needsMfaCode(user.mfa)) redirect("/");
  return (
    <I18nProvider locale={locale}>
      <AuthCard
        eyebrow="MAYA"
        title={tr("Verificación en dos pasos")}
        description={tr("Escribe el código de tu app de verificación para terminar de entrar.")}
        footer={
          <form action="/auth/signout" method="post" className="text-center">
            <button type="submit" className="text-xs text-ink-muted underline-offset-2 hover:underline">
              {tr("Entrar con otra cuenta")}
            </button>
          </form>
        }
      >
        <TotpVerify />
      </AuthCard>
    </I18nProvider>
  );
}
