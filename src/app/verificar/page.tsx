import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { needsMfaCode } from "@/lib/mfa";
import { getLocale, getTr } from "@/lib/i18n/server";
import { I18nProvider } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";
import { AuthCard } from "@/components/security/auth-card";
import { TotpVerify } from "@/components/security/totp-verify";
import { ToastProvider } from "@/components/ui/toast";
import { safeNext } from "@/lib/safe-next";

export async function generateMetadata() {
  return { title: (await getTr(PROFILE))("Verificación") };
}

/** Paso 2 al entrar: código de la app de verificación. */
export default async function VerificarPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const [user, locale, tr, sp] = await Promise.all([getCurrentUser(), getLocale(), getTr(PROFILE), searchParams]);
  const next = safeNext(sp.next);
  if (!needsMfaCode(user.mfa)) redirect(next);
  return (
    <I18nProvider locale={locale}>
      <ToastProvider>
        <AuthCard
          side={{ eyebrow: tr("Verificación"), title: tr("Un paso más para entrar.") }}
          footer={
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-ink-muted">
              <span>{tr("¿Perdiste tu celular? Pide a administración que restablezca tu verificación.")}</span>
              <form action="/auth/signout" method="post">
                <button type="submit" className="underline-offset-2 hover:text-ink hover:underline">
                  {tr("Entrar con otra cuenta")}
                </button>
              </form>
            </div>
          }
        >
          <TotpVerify firstName={user.fullName.split(" ")[0] ?? ""} next={next} />
        </AuthCard>
      </ToastProvider>
    </I18nProvider>
  );
}
