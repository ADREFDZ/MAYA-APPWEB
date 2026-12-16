import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MayaLogo } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import type { SelectionUnit } from "@/app/(workspace)/erp/sales/selection-shared";
import { PublicNoticeForm } from "./notice-sign-form";

export const metadata: Metadata = { title: "Tu material está listo", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

type PublicNotice =
  | { state: "invalido" | "vencido" }
  | { state: "vigente"; folio: string; order_folio: string; project: string | null; customer: string | null; units: SelectionUnit[]; total_qty: number; text: string; ready_since: string; free_until: string; expires_at: string };

/** Aviso de material disponible desde el celular del cliente: solo con la clave del enlace, sin precios. */
export default async function AvisoPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) notFound();
  const supabase = await createClient();
  const { data } = await supabase.rpc("erp_notice_public_get", { p_token: token });
  const n = (data ?? { state: "invalido" }) as PublicNotice;
  return (
    <main className="min-h-screen bg-(--surface-subtle) px-4 py-8">
      <div className="mx-auto max-w-xl space-y-5">
        <header className="flex items-center justify-between">
          <MayaLogo className="h-6 w-auto" />
          {n.state === "vigente" && <span className="font-mono text-sm text-(--ink-muted)">Pedido {n.order_folio}</span>}
        </header>
        {n.state !== "vigente" ? (
          <section className="rounded-2xl bg-white p-6 text-center shadow-sm">
            <p className="text-lg font-semibold text-(--ink)">{n.state === "vencido" ? "Este enlace venció" : "Este enlace ya no es válido"}</p>
            <p className="mt-2 text-sm text-(--ink-muted)">
              {n.state === "vencido" ? "Pide a tu asesor de MAYA un enlace nuevo." : "Puede que el aviso ya esté firmado o que tu asesor haya enviado un enlace nuevo. Si tienes dudas, escríbele."}
            </p>
          </section>
        ) : (
          <PublicNoticeForm token={token} notice={n} />
        )}
        <p className="text-center text-xs text-(--ink-muted)">MAYA STONE IMPORTS · León, Guanajuato</p>
      </div>
    </main>
  );
}
