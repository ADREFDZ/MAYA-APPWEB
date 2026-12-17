import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { CatalogHome } from "../../../_section/catalog-home";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Resumen de productos") };
}

const READERS = ["erp.catalog.read", "erp.catalog.manage", "erp.inventory.read", "erp.inventory.manage", "crm.accounts.read_all", "crm.accounts.read_own", "erp.purchasing.read", "erp.purchasing.manage"];

/** Catálogos › Resumen (ADR-101): ver CatalogHome. */
export default async function CatalogResumenPage() {
  const user = await getCurrentUser();
  if (!READERS.some((p) => user.permissions.has(p))) redirect("/");
  return <CatalogHome user={user} />;
}
