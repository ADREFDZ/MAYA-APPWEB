import Link from "next/link";
import { Alert, Field, Input, PasswordInput, SubmitButton } from "@/components/ui";
import { AuthCard } from "@/components/security/auth-card";
import { signIn } from "./actions";
import { getTr } from "@/lib/i18n/server";
import { PROFILE } from "@/lib/i18n/phrases/profile";

export async function generateMetadata() {
  return { title: (await getTr(PROFILE))("Entrar") };
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const tr = await getTr(PROFILE);
  const { error } = await searchParams;

  return (
    <AuthCard side={{ eyebrow: "Stone Imports", title: tr("Clientes, inventario por placa, ventas y cobranza en un solo sistema.") }}>
      <form action={signIn} className="mx-auto w-full max-w-sm space-y-6" style={{ animation: "maya-fade-up 240ms ease-out" }}>
        <div>
          <p className="type-data text-ink-muted">MAYA</p>
          <h1 className="mt-1 text-title">{tr("Entrar")}</h1>
        </div>

        <Field label={tr("Correo")} htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" required autoFocus />
        </Field>

        <div>
          <Field label={tr("Contraseña")} htmlFor="password">
            <PasswordInput
              id="password"
              name="password"
              autoComplete="current-password"
              required
              showLabel={tr("Mostrar contraseña")}
              hideLabel={tr("Ocultar contraseña")}
            />
          </Field>
          <div className="mt-2 flex justify-end">
            <Link href="/login/recuperar" className="text-xs text-ink-muted underline-offset-2 hover:text-ink hover:underline">
              {tr("¿Olvidaste tu contraseña?")}
            </Link>
          </div>
        </div>

        {error && <Alert tone="danger">{error === "formato" ? tr("Revisa el correo y la contraseña") : tr("Correo o contraseña incorrectos")}</Alert>}

        <SubmitButton className="w-full" pendingLabel={tr("Entrando…")}>
          {tr("Entrar")}
        </SubmitButton>
      </form>
    </AuthCard>
  );
}
