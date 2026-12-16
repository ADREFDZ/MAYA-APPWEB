import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MayaLogo } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import type { SelectionUnit } from "@/app/(workspace)/erp/sales/selection-shared";
import { PublicSignForm } from "./sign-form";

export const metadata: Metadata = { title: "Hoja de selección", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

type PublicSheet =
  | { state: "invalido" | "vencido" }
  | { state: "vigente"; folio: string; order_folio: string; project: string | null; customer: string | null; units: SelectionUnit[]; total_qty: number; terms: string; expires_at: string; doc_hash: string };

/**
 * Página pública para que el cliente firme su hoja de selección desde el celular (excepción aprobada por Adrian a
 * «no hay documentos públicos»): solo con la clave del enlace, vence en 3 días, sirve una vez y no muestra precios.
 */
export default async function FirmaPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) notFound();
  const supabase = await createClient();
  const { data } = await supabase.rpc("erp_selection_public_get", { p_token: token });
  const s = (data ?? { state: "invalido" }) as PublicSheet;

  return (
    <main className="min-h-screen bg-(--surface-subtle) px-4 py-8">
      <div className="mx-auto max-w-xl space-y-5">
        <header className="flex items-center justify-between">
          <MayaLogo className="h-6 w-auto" />
          {s.state === "vigente" && <span className="font-mono text-sm text-(--ink-muted)">{s.folio}</span>}
        </header>
        {s.state !== "vigente" ? (
          <section className="rounded-2xl bg-white p-6 text-center shadow-sm">
            <p className="text-lg font-semibold text-(--ink)">{s.state === "vencido" ? "Este enlace venció" : "Este enlace ya no es válido"}</p>
            <p className="mt-2 text-sm text-(--ink-muted)">
              {s.state === "vencido" ? "Pide a tu asesor de MAYA un enlace nuevo." : "Puede que la hoja ya esté firmada o que tu asesor haya enviado un enlace nuevo. Si tienes dudas, escríbele."}
            </p>
          </section>
        ) : (
          <PublicSignForm token={token} sheet={s} />
        )}
        <p className="text-center text-xs text-(--ink-muted)">MAYA STONE IMPORTS · León, Guanajuato</p>
      </div>
    </main>
  );
}
