import { Alert, Button, Field, Input, MayaLogo } from "@/components/ui";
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
    <main className="grid min-h-screen md:grid-cols-2">
      <section className="surface-inverse hidden flex-col justify-between p-12 md:flex">
        <MayaLogo tone="light" className="w-32" />
        <div>
          <p className="type-data text-ink-muted">Stone Imports</p>
          <p className="mt-3 max-w-sm text-highlight">
            {tr("Clientes, inventario por placa, ventas y cobranza en un solo")}
            {tr("sistema.")}
          </p>
        </div>
        <p className="type-data text-ink-muted">MAYA</p>
      </section>

      <section className="flex items-center justify-center p-6">
        <form action={signIn} className="w-full max-w-sm space-y-6">
          <div className="md:hidden">
            <MayaLogo className="w-24" />
          </div>
          <div>
            <p className="type-data text-ink-muted">MAYA</p>
            <h1 className="mt-1 text-title">{tr("Entrar")}</h1>
          </div>

          <Field label={tr("Correo")} htmlFor="email">
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
            />
          </Field>

          <Field label={tr("Contraseña")} htmlFor="password">
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </Field>

          {error && <Alert tone="danger">{error}</Alert>}

          <Button type="submit" className="w-full">
            {tr("Entrar")}
          </Button>
        </form>
      </section>
    </main>
  );
}
