import { MayaLogo } from "@/components/ui";

/** Marco de las pantallas de acceso (verificación en dos pasos), igual que el inicio de sesión. */
export function AuthCard({ eyebrow, title, description, children, footer }: { eyebrow: string; title: string; description?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="w-full max-w-sm space-y-6">
        <MayaLogo className="w-24" />
        <div>
          <p className="type-data text-ink-muted">{eyebrow}</p>
          <h1 className="mt-1 text-title">{title}</h1>
          {description && <p className="mt-2 text-sm leading-relaxed text-ink-muted">{description}</p>}
        </div>
        {children}
        {footer}
      </div>
    </main>
  );
}
