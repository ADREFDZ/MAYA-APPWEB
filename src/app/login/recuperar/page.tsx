import Link from "next/link";
import { Alert, Field, Input, SubmitButton } from "@/components/ui";
import { AuthCard } from "@/components/security/auth-card";
import { requestPasswordReset } from "../actions";
import { getTr } from "@/lib/i18n/server";
import { PROFILE } from "@/lib/i18n/phrases/profile";

export async function generateMetadata() {
  return { title: (await getTr(PROFILE))("Recuperar contraseña") };
}

/** Paso 1 de «¿Olvidaste tu contraseña?»: escribir el correo para recibir el enlace. */
export default async function RecuperarPage({
  searchParams,
}: {
  searchParams: Promise<{ enviado?: string; vencido?: string; error?: string }>;
}) {
  const tr = await getTr(PROFILE);
  const { enviado, vencido, error } = await searchParams;

  return (
    <AuthCard
      side={{
        eyebrow: tr("Recuperar contraseña"),
        title: tr("Recupera el acceso con un enlace en tu correo."),
        points: [
          { strong: tr("Revisa tu correo."), rest: tr("El enlace llega en un par de minutos; busca también en spam.") },
          { strong: tr("Úsalo pronto."), rest: tr("Vence en una hora y solo sirve una vez.") },
          { strong: tr("Verificación en dos pasos."), rest: tr("Si la tienes activada, te pediremos el código de tu app antes de guardar.") },
        ],
      }}
    >
      <div className="mx-auto w-full max-w-sm space-y-6" style={{ animation: "maya-fade-up 240ms ease-out" }}>
        <div>
          <p className="type-data text-ink-muted">MAYA</p>
          <h1 className="mt-1 text-title">{enviado ? tr("Revisa tu correo") : tr("Recuperar contraseña")}</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            {enviado
              ? tr("Si el correo está registrado en MAYA, te llegará un enlace para crear una contraseña nueva. Puedes cerrar esta pestaña.")
              : tr("Escribe el correo con el que entras y te enviaremos un enlace para crear una contraseña nueva.")}
          </p>
        </div>

        {vencido && <Alert tone="warning">{tr("El enlace ya se usó o venció. Pide uno nuevo.")}</Alert>}

        {!enviado && (
          <form action={requestPasswordReset} className="space-y-6">
            <Field label={tr("Correo")} htmlFor="email">
              <Input id="email" name="email" type="email" autoComplete="email" required autoFocus />
            </Field>
            {error && (
              <Alert tone="danger">
                {error === "limite" ? tr("Ya enviamos un enlace hace un momento. Espera un minuto e intenta de nuevo.") : tr("Escribe un correo válido")}
              </Alert>
            )}
            <SubmitButton className="w-full" pendingLabel={tr("Enviando…")}>
              {tr("Enviar enlace")}
            </SubmitButton>
          </form>
        )}

        <Link href="/login" className="inline-flex text-sm text-ink-muted underline-offset-2 hover:text-ink hover:underline">
          {tr("Volver a entrar")}
        </Link>
      </div>
    </AuthCard>
  );
}
