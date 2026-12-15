import { MayaLogo } from "@/components/ui";

/**
 * Marco de las pantallas de acceso (verificación en dos pasos), igual que el inicio de sesión:
 * a la izquierda el panel MAYA con el porqué; a la derecha el paso actual. En celular, solo el paso.
 */
export function AuthCard({
  side,
  children,
  footer,
}: {
  side: { eyebrow: string; title: string; points?: { strong: string; rest: string }[] };
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <main className="grid min-h-screen bg-canvas md:grid-cols-[minmax(340px,5fr)_7fr]">
      <section className="surface-inverse hidden flex-col justify-between p-12 md:flex">
        <MayaLogo tone="light" className="w-32" />
        <div className="max-w-sm">
          <p className="type-data text-ink-muted">{side.eyebrow}</p>
          <p className="mt-3 text-highlight">{side.title}</p>
          {side.points && (
            <ul className="mt-8 space-y-3">
              {side.points.map((p) => (
                <li key={p.strong} className="flex gap-3 text-sm leading-relaxed text-(--maya-warm-gray-1)">
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-white/25" aria-hidden>
                    <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m5 12 5 5 9-10" />
                    </svg>
                  </span>
                  <span>
                    <span className="font-medium text-white">{p.strong}</span> {p.rest}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="type-data text-ink-muted">MAYA Stone Imports</p>
      </section>

      <section className="flex flex-col px-6 py-8 md:px-16 md:py-12">
        <MayaLogo className="mb-8 w-24 md:hidden" />
        <div className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center">{children}</div>
        {footer && <div className="mx-auto mt-10 w-full max-w-lg">{footer}</div>}
      </section>
    </main>
  );
}
