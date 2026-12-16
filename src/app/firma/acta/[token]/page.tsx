import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MayaLogo } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import type { ActLine } from "@/app/(workspace)/erp/sales/acts-shared";
import { PublicActForm } from "./act-sign-form";

export const metadata: Metadata = { title: "Acta de entrega", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

type PublicAct =
  | { state: "invalido" | "vencido" }
  | { state: "vigente"; folio: string; order_folio: string; project: string | null; customer: string | null; delivered_on: string | null; lines: ActLine[]; terms: string; expires_at: string };

/** Acta de entrega desde el celular de quien recibe: solo con la clave del enlace, vence en 3 días, sin precios. */
export default async function ActaPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) notFound();
  const supabase = await createClient();
  const { data } = await supabase.rpc("erp_act_public_get", { p_token: token });
  const a = (data ?? { state: "invalido" }) as PublicAct;
  return (
    <main className="min-h-screen bg-(--surface-subtle) px-4 py-8">
      <div className="mx-auto max-w-xl space-y-5">
        <header className="flex items-center justify-between">
          <MayaLogo className="h-6 w-auto" />
          {a.state === "vigente" && <span className="font-mono text-sm text-(--ink-muted)">{a.folio}</span>}
        </header>
        {a.state !== "vigente" ? (
          <section className="rounded-2xl bg-white p-6 text-center shadow-sm">
            <p className="text-lg font-semibold text-(--ink)">{a.state === "vencido" ? "Este enlace venció" : "Este enlace ya no es válido"}</p>
            <p className="mt-2 text-sm text-(--ink-muted)">
              {a.state === "vencido" ? "Pide a tu asesor de MAYA un enlace nuevo." : "Puede que el acta ya esté firmada o que tu asesor haya enviado un enlace nuevo. Si tienes dudas, escríbele."}
            </p>
          </section>
        ) : (
          <PublicActForm token={token} act={a} />
        )}
        <p className="text-center text-xs text-(--ink-muted)">MAYA STONE IMPORTS · León, Guanajuato</p>
      </div>
    </main>
  );
}
