import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { needsMfaCode } from "@/lib/mfa";
import { getLocale, getTr } from "@/lib/i18n/server";
import { I18nProvider } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";
import { AuthCard } from "@/components/security/auth-card";
import { TotpEnroll } from "@/components/security/totp-enroll";
import { ToastProvider } from "@/components/ui/toast";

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
      <ToastProvider>
        <AuthCard
          side={{
            eyebrow: tr("Seguridad"),
            title: another ? tr("Un segundo dispositivo, por si pierdes tu celular.") : tr("Protege tu cuenta con un código de tu celular."),
            points: [
              { strong: tr("Una sola vez por dispositivo."), rest: tr("Después entras directo.") },
              { strong: tr("Aunque roben tu contraseña,"), rest: tr("nadie entra sin tu celular.") },
              { strong: tr("Toma un minuto."), rest: tr("Gratis, sin mensajes SMS.") },
            ],
          }}
          footer={
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-ink-muted">
              <span>{tr("¿Problemas? Pide ayuda a administración.")}</span>
              {another ? (
                <a href="/perfil#verificacion" className="underline-offset-2 hover:text-ink hover:underline">
                  {tr("Cancelar")}
                </a>
              ) : (
                <form action="/auth/signout" method="post">
                  <button type="submit" className="underline-offset-2 hover:text-ink hover:underline">
                    {tr("Cerrar sesión")}
                  </button>
                </form>
              )}
            </div>
          }
        >
          <TotpEnroll deviceName={another ? "Dispositivo 2" : "Celular"} firstName={user.fullName.split(" ")[0] ?? ""} another={another} />
        </AuthCard>
      </ToastProvider>
    </I18nProvider>
  );
}
