import { Badge, Button, Card, Panel, PanelHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { initials } from "@/lib/initials";
import { PasswordForm } from "./password-form";
import { ProfileForm } from "./profile-form";
import { SessionsControl } from "./sessions-control";

export const metadata = { title: "Mi perfil" };

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", day: "numeric", month: "long", year: "numeric" }).format(new Date(iso)) : "—";

export default async function PerfilPage() {
  const user = await getCurrentUser();
  const supabase = await createClient();
  const [{ data: meta }, { data: assignments }] = await Promise.all([
    supabase.from("profiles").select("created_at, password_changed_at").eq("id", user.id).single(),
    supabase.from("routing_contacts").select("kind, label, region:sales_regions (name)").eq("profile_id", user.id),
  ]);
  const responsibleFor = ((assignments ?? []) as unknown as { kind: string; label: string; region: { name: string } | null }[])
    .map((a) => (a.kind === "region" ? `Región ${a.region?.name ?? ""}` : a.label))
    .join(", ");

  return (
    <div className="space-y-6">
      <div>
        <p className="type-data text-ink-muted">Cuenta</p>
        <h1 className="mt-1 text-3xl font-medium text-ink">Mi perfil</h1>
      </div>

      <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* Resumen */}
        <Card className="flex h-fit flex-col items-center gap-5 p-6 text-center lg:sticky lg:top-4">
          <span
            className="flex size-20 items-center justify-center rounded-full bg-surface-inverse text-2xl font-medium text-ink-on-inverse"
            aria-hidden
          >
            {initials(user.fullName, user.email)}
          </span>
          <div className="min-w-0 w-full">
            <p className="truncate text-lg font-medium text-ink">{user.fullName || "Sin nombre"}</p>
            <p className="truncate text-sm text-ink-muted">{user.email}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-1.5">
            {user.roles.length ? user.roles.map((r) => <Badge key={r.code}>{r.name}</Badge>) : <Badge>Sin rol</Badge>}
          </div>

          <dl className="w-full space-y-3 border-t border-card-border pt-5 text-left text-sm">
            {responsibleFor && (
              <div className="flex justify-between gap-3">
                <dt className="text-ink-muted">Responsable de</dt>
                <dd className="text-right font-medium text-ink">{responsibleFor}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">Miembro desde</dt>
              <dd className="text-right font-medium text-ink">{fmtDate(meta?.created_at)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">Contraseña</dt>
              <dd className="text-right font-medium text-ink">
                {meta?.password_changed_at ? `Cambiada el ${fmtDate(meta.password_changed_at)}` : "Sin cambios"}
              </dd>
            </div>
          </dl>

          <form action="/auth/signout" method="post" className="w-full border-t border-card-border pt-5">
            <Button type="submit" variant="danger" className="w-full">
              Cerrar sesión
            </Button>
          </form>
        </Card>

        {/* Detalle */}
        <div className="space-y-6">
          <Panel className="shadow-card">
            <PanelHeader title="Información personal" />
            <div className="p-6">
              <ProfileForm fullName={user.fullName} phone={user.phone} email={user.email} />
            </div>
          </Panel>

          <Panel id="contrasena" className="scroll-mt-4 shadow-card">
            <PanelHeader title="Seguridad" />
            <div className="divide-y divide-(--border-card)">
              <section className="grid gap-4 p-6 md:grid-cols-[220px_minmax(0,1fr)]">
                <div>
                  <h3 className="text-sm font-medium text-ink">Contraseña</h3>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    Usa una contraseña que solo tú conozcas. Al cambiarla, se cierran tus sesiones en otros dispositivos.
                  </p>
                </div>
                <PasswordForm />
              </section>
              <section className="grid gap-4 p-6 md:grid-cols-[220px_minmax(0,1fr)]">
                <div>
                  <h3 className="text-sm font-medium text-ink">Otros dispositivos</h3>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    Si entraste desde otra computadora o un celular que ya no usas, cierra esas sesiones. Esta sesión sigue abierta.
                  </p>
                </div>
                <SessionsControl />
              </section>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
