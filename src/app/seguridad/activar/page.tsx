import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { needsMfaCode } from "@/lib/mfa";
import { getLocale, getTr } from "@/lib/i18n/server";
import { I18nProvider } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";
import { AuthCard } from "@/components/security/auth-card";
import { TotpEnroll } from "@/components/security/totp-enroll";

export async function generateMetadata() {
  return { title: (await getTr(PROFILE))("Activar verificación") };
}

/**
 * Activar la verificación en dos pasos. Es obligatoria para todos al dejar la contraseña temporal;
 * con ?otro=1 agrega un segundo dispositivo (solo con la sesión ya verificada).
 */
export default async function ActivarPage({ searchParams }: { searchParams: Promise<{ otro?: string }> }) {
  const [{ otro }, user, locale, tr] = await Promise.all([searchParams, getCurrentUser(), getLocale(), getTr(PROFILE)]);
  if (needsMfaCode(user.mfa)) redirect("/verificar");
  const another = otro === "1";
  if (user.mfa.next === "aal2" && !another) redirect("/");
  return (
    <I18nProvider locale={locale}>
      <AuthCard
        eyebrow={tr("Seguridad")}
        title={another ? tr("Agregar otro dispositivo") : tr("Activa la verificación en dos pasos")}
        description={
          another
            ? tr("Útil por si pierdes o cambias de celular: podrás entrar con cualquiera de los dos.")
            : tr("Para proteger la información de MAYA, además de tu contraseña se pedirá un código de tu celular al entrar. Solo toma un minuto.")
        }
        footer={
          another ? null : (
            <form action="/auth/signout" method="post" className="text-center">
              <button type="submit" className="text-xs text-ink-muted underline-offset-2 hover:underline">
                {tr("Cerrar sesión")}
              </button>
            </form>
          )
        }
      >
        <TotpEnroll deviceName={another ? "Dispositivo 2" : "Celular"} doneHref={another ? "/perfil#verificacion" : "/"} />
      </AuthCard>
    </I18nProvider>
  );
}
