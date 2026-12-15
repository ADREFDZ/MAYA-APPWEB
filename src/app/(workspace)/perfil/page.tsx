import { Badge, Button, Card, Panel, PanelHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { initials } from "@/lib/initials";
import { PasswordForm } from "./password-form";
import { ProfileForm } from "./profile-form";
import { SessionsControl } from "./sessions-control";
import { MfaSection } from "./mfa-section";
import { getTr } from "@/lib/i18n/server";
import { PROFILE } from "@/lib/i18n/phrases/profile";
import { dateFormat } from "@/lib/i18n/format";

export async function generateMetadata() {
  return { title: (await getTr(PROFILE))("Mi perfil") };
}

const fmtDate = (iso: string | null | undefined) =>
  iso ? dateFormat({ timeZone: "America/Mexico_City", day: "numeric", month: "long", year: "numeric" }).format(new Date(iso)) : "—";

export default async function PerfilPage() {
  const tr = await getTr(PROFILE);
  const user = await getCurrentUser();
  const supabase = await createClient();
  const [{ data: meta }, { data: assignments }] = await Promise.all([
    supabase.from("profiles").select("created_at, password_changed_at").eq("id", user.id).single(),
    supabase.from("routing_contacts").select("kind, label, region:sales_regions (name)").eq("profile_id", user.id),
  ]);
  const responsibleFor = ((assignments ?? []) as unknown as { kind: string; label: string; region: { name: string } | null }[])
    .map((a) => (a.kind === "region" ? tr("Región {name}", { name: a.region?.name ?? "" }) : a.label))
    .join(", ");

  return (
    <div className="space-y-6">
      <div>
        <p className="type-data text-ink-muted">{tr("Cuenta")}</p>
        <h1 className="mt-1 text-3xl font-medium text-ink">{tr("Mi perfil")}</h1>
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
            <p className="truncate text-lg font-medium text-ink">{user.fullName || tr("Sin nombre")}</p>
            <p className="truncate text-sm text-ink-muted">{user.email}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-1.5">
            {user.roles.length ? user.roles.map((r) => <Badge key={r.code}>{r.name}</Badge>) : <Badge>{tr("Sin rol")}</Badge>}
          </div>

          <dl className="w-full space-y-3 border-t border-card-border pt-5 text-left text-sm">
            {responsibleFor && (
              <div className="flex justify-between gap-3">
                <dt className="text-ink-muted">{tr("Responsable de")}</dt>
                <dd className="text-right font-medium text-ink">{responsibleFor}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">{tr("Miembro desde")}</dt>
              <dd className="text-right font-medium text-ink">{fmtDate(meta?.created_at)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">{tr("Contraseña")}</dt>
              <dd className="text-right font-medium text-ink">
                {meta?.password_changed_at ? tr("Cambiada el {date}", { date: fmtDate(meta.password_changed_at) }) : tr("Sin cambios")}
              </dd>
            </div>
          </dl>

          <form action="/auth/signout" method="post" className="w-full border-t border-card-border pt-5">
            <Button type="submit" variant="danger" className="w-full">
              {tr("Cerrar sesión")}
            </Button>
          </form>
        </Card>

        {/* Detalle */}
        <div className="space-y-6">
          <Panel className="shadow-card">
            <PanelHeader title={tr("Información personal")} />
            <div className="p-6">
              <ProfileForm fullName={user.fullName} phone={user.phone} email={user.email} />
            </div>
          </Panel>

          <Panel id="contrasena" className="scroll-mt-4 shadow-card">
            <PanelHeader title={tr("Seguridad")} />
            <div className="divide-y divide-(--border-card)">
              <section className="grid gap-4 p-6 md:grid-cols-[220px_minmax(0,1fr)]">
                <div>
                  <h3 className="text-sm font-medium text-ink">{tr("Contraseña")}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    {tr("Usa una contraseña que solo tú conozcas. Al cambiarla, se cierran tus sesiones en otros dispositivos.")}
                  </p>
                </div>
                <PasswordForm needsCode={user.mfa.next === "aal2"} />
              </section>
              <section id="verificacion" className="grid scroll-mt-4 gap-4 p-6 md:grid-cols-[220px_minmax(0,1fr)]">
                <div>
                  <h3 className="text-sm font-medium text-ink">{tr("Verificación en dos pasos")}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    {tr("Al entrar se pide un código de la app de tu celular. Agrega un segundo dispositivo por si pierdes o cambias de celular.")}
                  </p>
                </div>
                <MfaSection />
              </section>
              <section className="grid gap-4 p-6 md:grid-cols-[220px_minmax(0,1fr)]">
                <div>
                  <h3 className="text-sm font-medium text-ink">{tr("Otros dispositivos")}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    {tr("Si entraste desde otra computadora o un celular que ya no usas, cierra esas sesiones. Esta sesión sigue abierta.")}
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
