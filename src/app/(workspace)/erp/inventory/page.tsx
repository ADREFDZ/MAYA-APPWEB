import { getLocale } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/session";
import { InventoryHome } from "../_section/inventory-home";
import { getTr } from "@/lib/i18n/server";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Inventario") };
}

/** Inicio de Inventario (Inventory Home de SPS). */
export default async function Page() {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  return <InventoryHome user={user} locale={locale} />;
}
