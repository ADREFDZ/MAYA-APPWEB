import Link from "next/link";
import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { DocumentsForm } from "./documents-form";
import { StorageForm } from "./storage-form";
import { getTr } from "@/lib/i18n/server";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Documentos impresos") };
}

/** Lo que sale en la cotización y el pedido impresos (ADR-075): datos de MAYA, cuentas bancarias y términos. */
export default async function DocumentosPage() {
  const tr = await getTr(ERP_SALES);
  const user = await getCurrentUser();
  const p = user.permissions;
  const canEdit = p.has("erp.config.manage") || p.has("admin.config.manage");
  if (!canEdit && !p.has("erp.orders.read") && !p.has("erp.orders.manage")) redirect("/");
  const supabase = await createClient();
  const [branches, settings, banks] = await Promise.all([
    supabase.from("branches").select("id, code, kind, legal_name, address_line1, address_line2, city, state, postal_code, phone, website, rfc").eq("is_active", true).order("code"),
    supabase.from("sales_settings").select("quote_terms, order_terms, storage_free_days, storage_fee, storage_notice_text").limit(1).maybeSingle(),
    supabase.from("bank_accounts").select("id, bank_name, currency_code, show_on_documents, is_active").order("position"),
  ]);
  type B = { id: string; code: string; kind: string; legal_name: string | null; address_line1: string | null; address_line2: string | null; city: string | null; state: string | null; postal_code: string | null; phone: string | null; website: string | null; rfc: string | null };
  const list = (branches.data ?? []) as B[];
  const main = list.find((b) => b.kind === "centro_distribucion") ?? list[0] ?? null;
  const s = settings.data as { quote_terms: string | null; order_terms: string | null; storage_free_days?: number; storage_fee?: number | null; storage_notice_text?: string } | null;
  const bankList = (banks.data ?? []) as { id: string; bank_name: string; currency_code: string; show_on_documents: boolean; is_active: boolean }[];
  const shown = bankList.filter((b) => b.is_active && b.show_on_documents);
  return (
    <div className="space-y-6">
      <PageHeader title={tr("Documentos impresos")} description={tr("Lo que sale en la cotización y el pedido. Al enviar una cotización o confirmar un pedido se guarda copia; reimprimirlo sale igual aunque esto cambie después.")} />
      {settings.error && <Alert tone="danger">{tr("No se pudo cargar. Revisa que se haya corrido la migración 20261210160000.")}</Alert>}
      <section className="max-w-3xl space-y-2 rounded-2xl border border-(--border-card) p-5 text-sm">
        <h2 className="font-semibold text-(--ink)">{tr("Datos de MAYA")}</h2>
        {main ? (
          <p className="text-(--ink-muted)">
            {[main.legal_name, main.address_line1, main.address_line2, [main.city, main.state, main.postal_code].filter(Boolean).join(" "), main.phone, main.website].filter(Boolean).join(" · ")}
          </p>
        ) : <p className="text-(--ink-muted)">{tr("No hay ubicación activa.")}</p>}
        <p className="text-xs text-(--ink-muted)">{tr("Se cambian en")} <Link href="/erp/setup/ubicaciones" className="font-medium text-(--ink) hover:underline">{tr("Configuración → Ubicaciones")}</Link>{tr(". El RFC se captura abajo.")}</p>
      </section>
      <section className="max-w-3xl space-y-2 rounded-2xl border border-(--border-card) p-5 text-sm">
        <h2 className="font-semibold text-(--ink)">{tr("Cuentas bancarias")}</h2>
        <p className="text-(--ink-muted)">{shown.length ? `Salen ${shown.length}: ${shown.map((b) => `${b.bank_name} ${b.currency_code}`).join(", ")}. En cada documento solo las de su moneda.` : tr("Ninguna cuenta sale en documentos todavía.")}</p>
        <Link href="/erp/setup/cuentas-bancarias" className="inline-block text-xs font-medium text-(--ink) hover:underline">{tr("Ver y editar cuentas bancarias →")}</Link>
      </section>
      <DocumentsForm branchId={main?.id ?? null} initial={{ rfc: main?.rfc ?? "", quote_terms: s?.quote_terms ?? "", order_terms: s?.order_terms ?? "" }} canEdit={canEdit} />
      <StorageForm canEdit={canEdit} initial={{ storage_free_days: String(s?.storage_free_days ?? 15), storage_fee: s?.storage_fee == null ? "" : String(s.storage_fee), storage_notice_text: s?.storage_notice_text ?? "" }} />
    </div>
  );
}
