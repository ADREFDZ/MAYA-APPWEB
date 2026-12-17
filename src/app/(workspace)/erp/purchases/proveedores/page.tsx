import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { PURCHASING_PERMS, SUPPLIER_SELECT, type SupplierRow } from "../shared";
import { SuppliersView } from "./suppliers-view";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Proveedores") };
}

const PERMS = PURCHASING_PERMS;

/** Inventory Suppliers / Vendors de SPS: la misma cuenta (tercero) marcada como proveedor (ADR-046). */
export default async function ProveedoresPage({ searchParams }: { searchParams: Promise<{ tipo?: string }> }) {
  const tr = await getTr(ERP_PURCHASES);
  const sp = await searchParams;
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const p = user.permissions;
  if (!PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const { data, error } = await supabase.from("accounts").select(SUPPLIER_SELECT).eq("is_supplier", true).order("legal_name").limit(2000);
  const en = locale === "en";
  return (
    <div className="space-y-5">
      <PageHeader title={en ? "Suppliers" : "Proveedores"} />
      {error && <Alert tone="danger">{tr("No se pudieron cargar los proveedores. Si es la primera vez, falta correr la migración de compras.")}</Alert>}
      <SuppliersView initialRows={(data ?? []) as unknown as SupplierRow[]} params={{ tipo: sp.tipo }} canEdit={p.has("erp.purchasing.manage")} />
    </div>
  );
}
