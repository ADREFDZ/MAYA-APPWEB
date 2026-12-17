import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { initials } from "@/lib/initials";
import { isTestAccount } from "@/lib/mfa";
import { ProfileForm } from "./profile-form";
import { SessionsControl } from "./sessions-control";
import { MfaSection } from "./mfa-section";
import { LanguageSwitch, PasswordDialogButton, SectionNav, SoundToggle } from "./profile-extras";
import { getTr } from "@/lib/i18n/server";
import { PROFILE } from "@/lib/i18n/phrases/profile";
import { dateFormat } from "@/lib/i18n/format";
import { BackLink, cn } from "@/components/ui";

export async function generateMetadata() {
  return { title: (await getTr(PROFILE))("Mi perfil") };
}

const fmtDate = (iso: string | null | undefined) =>
  iso ? dateFormat({ timeZone: "America/Mexico_City", day: "numeric", month: "short", year: "numeric" }).format(new Date(iso)) : "—";

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4 overflow-hidden rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)">
      <header className="px-6 pb-4 pt-5">
        <h2 className="text-lg font-medium text-ink">{title}</h2>
        {description && <p className="mt-1 text-sm text-ink-muted">{description}</p>}
      </header>
      <div className="divide-y divide-(--border-card) border-t border-(--border-card)">{children}</div>
    </section>
  );
}

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-4 px-6 py-5 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8">
      <div>
        <h3 className="text-sm font-medium text-ink">{title}</h3>
        {hint && <p className="mt-1 text-xs leading-relaxed text-ink-muted">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2.5 text-sm text-ink">
      <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold !text-white", ok ? "bg-(--maya-status-ok)" : "bg-(--maya-status-warning)")} aria-hidden>
        {ok ? "✓" : "!"}
      </span>
      {children}
    </li>
  );
}

function Chip({ tone = "neutral", children }: { tone?: "ok" | "warning" | "neutral"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs",
        tone === "ok" && "border-ok/25 bg-ok/10 text-ok",
        tone === "warning" && "border-warning/30 bg-warning/10 text-warning",
        tone === "neutral" && "border-(--border-card) bg-white text-ink-muted",
      )}
    >
      {tone !== "neutral" && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

export default async function PerfilPage() {
  const tr = await getTr(PROFILE);
  const user = await getCurrentUser();
  const supabase = await createClient();
  const [{ data: meta }, { data: assignments }, { data: sound }, { data: devices }] = await Promise.all([
    supabase.from("profiles").select("created_at, password_changed_at").eq("id", user.id).single(),
    supabase.from("routing_contacts").select("kind, label, region:sales_regions (name)").eq("profile_id", user.id),
    supabase.from("profiles").select("notification_sound").eq("id", user.id).maybeSingle(),
    supabase.auth.mfa.listFactors(),
  ]);
  const responsibleFor = ((assignments ?? []) as unknown as { kind: string; label: string; region: { name: string } | null }[])
    .map((a) => (a.kind === "region" ? tr("Región {name}", { name: a.region?.name ?? "" }) : a.label))
    .join(", ");
  const mfaOn = user.mfa.next === "aal2";
  const deviceCount = (devices?.totp ?? []).filter((f) => f.status === "verified").length;
  const ownPassword = !user.mustChangePassword;
  const test = isTestAccount(user.email);

  const sections = [
    { id: "informacion", label: tr("Información personal") },
    { id: "seguridad", label: tr("Seguridad") },
    { id: "notificaciones", label: tr("Notificaciones") },
    { id: "preferencias", label: tr("Preferencias") },
  ];

  return (
    <div className="space-y-6">
      <BackLink fallback="/" fallbackLabel={tr("Inicio")} className="mb-0" />
      {/* Encabezado */}
      <div className="flex flex-col gap-5 rounded-(--radius-card) border border-(--border-card) bg-white p-6 shadow-(--shadow-card) sm:flex-row sm:items-center">
        <span className="flex size-16 shrink-0 items-center justify-center rounded-full bg-surface-inverse text-xl font-medium text-ink-on-inverse sm:size-18" aria-hidden>
          {initials(user.fullName, user.email)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="type-data text-ink-muted">{tr("Mi perfil")}</p>
          <h1 className="mt-1 truncate text-2xl font-medium text-ink">{user.fullName || tr("Sin nombre")}</h1>
          <p className="mt-0.5 truncate text-sm text-ink-muted">
            {user.email}
            {user.roles.length ? ` · ${user.roles.map((r) => r.name).join(" · ")}` : ` · ${tr("Sin rol")}`}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {!test && <Chip tone={mfaOn ? "ok" : "warning"}>{mfaOn ? tr("Verificación en dos pasos activa") : tr("Sin verificación en dos pasos")}</Chip>}
            <Chip tone={ownPassword ? "ok" : "warning"}>
              {ownPassword
                ? meta?.password_changed_at
                  ? tr("Contraseña propia · cambiada el {date}", { date: fmtDate(meta.password_changed_at) })
                  : tr("Contraseña propia")
                : tr("Contraseña temporal")}
            </Chip>
            <Chip>{tr("Miembro desde {date}", { date: fmtDate(meta?.created_at) })}</Chip>
          </div>
        </div>
        <form action="/auth/signout" method="post" className="shrink-0">
          <button type="submit" className="rounded-full border border-(--border-card) bg-white px-4 py-2 text-sm text-ink hover:bg-(--surface-subtle)">
            {tr("Cerrar sesión")}
          </button>
        </form>
      </div>

      <div className="grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
        <div>
          <SectionNav sections={sections} />
        </div>

        <div className="space-y-6">
          <Section id="informacion" title={tr("Información personal")} description={tr("Así te ve tu equipo en la app.")}>
            <Row title={tr("Nombre y contacto")}>
              <ProfileForm fullName={user.fullName} phone={user.phone} email={user.email} />
            </Row>
            {responsibleFor && (
              <Row title={tr("Responsable de")} hint={tr("Lo asigna administración.")}>
                <p className="text-sm text-ink">{responsibleFor}</p>
              </Row>
            )}
          </Section>

          <Section
            id="seguridad"
            title={tr("Seguridad")}
            description={ownPassword && (mfaOn || test) ? tr("Tu cuenta está bien protegida.") : tr("Te falta un paso para proteger tu cuenta.")}
          >
            <Row title={tr("Estado")}>
              <ul className="space-y-2">
                <Check ok={ownPassword}>{ownPassword ? tr("Contraseña propia") : tr("Sigues con la contraseña temporal: cámbiala")}</Check>
                {!test && <Check ok={mfaOn}>{mfaOn ? tr("Verificación en dos pasos activa") : tr("Verificación en dos pasos: se activa al cambiar tu contraseña")}</Check>}
                {mfaOn && <Check ok={deviceCount > 1}>{deviceCount > 1 ? tr("{n} dispositivos registrados", { n: String(deviceCount) }) : tr("Solo 1 dispositivo · agrega otro por si pierdes tu celular")}</Check>}
              </ul>
            </Row>
            <Row
              title={tr("Contraseña")}
              hint={meta?.password_changed_at ? tr("Cambiada el {date}. Al cambiarla se cierran tus otras sesiones.", { date: fmtDate(meta.password_changed_at) }) : tr("Al cambiarla se cierran tus otras sesiones.")}
            >
              <PasswordDialogButton needsCode={mfaOn} />
            </Row>
            {!test && (
              <Row title={tr("Verificación en dos pasos")} hint={tr("Código de tu celular al iniciar sesión.")}>
                <div id="verificacion" className="scroll-mt-4">
                  <MfaSection />
                </div>
              </Row>
            )}
            <Row title={tr("Sesiones abiertas")} hint={tr("Computadoras y celulares donde entraste. Esta sesión sigue abierta.")}>
              <SessionsControl />
            </Row>
          </Section>

          <Section id="notificaciones" title={tr("Notificaciones")} description={tr("Qué avisos llegan por correo lo define administración.")}>
            <Row title={tr("En la app")}>
              <SoundToggle initial={(sound as { notification_sound?: boolean } | null)?.notification_sound ?? true} />
            </Row>
          </Section>

          <Section id="preferencias" title={tr("Preferencias")}>
            <Row title={tr("Idioma")} hint={tr("Solo cambia para ti. Los documentos impresos siempre van en español.")}>
              <LanguageSwitch />
            </Row>
          </Section>
        </div>
      </div>
    </div>
  );
}
