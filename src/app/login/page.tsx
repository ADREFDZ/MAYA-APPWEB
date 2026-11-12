import { Alert, Button, Field, Input, MayaLogo } from "@/components/ui";
import { signIn } from "./actions";

export const metadata = { title: "Entrar" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main className="grid min-h-screen md:grid-cols-2">
      <section className="surface-inverse hidden flex-col justify-between p-12 md:flex">
        <MayaLogo tone="light" className="w-32" />
        <div>
          <p className="type-data text-ink-muted">Stone Imports</p>
          <p className="mt-3 max-w-sm text-highlight">
            Clientes, inventario por placa, ventas y cobranza en un solo
            sistema.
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
            <h1 className="mt-1 text-title">Entrar</h1>
          </div>

          <Field label="Correo" htmlFor="email">
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
            />
          </Field>

          <Field label="Contraseña" htmlFor="password">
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
            Entrar
          </Button>
        </form>
      </section>
    </main>
  );
}
