import { getLocale } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/session";
import { InventoryHome } from "../_section/inventory-home";

export const metadata = { title: "Inventario" };

/** Inicio de Inventario (Inventory Home de SPS). */
export default async function Page() {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  return <InventoryHome user={user} locale={locale} />;
}
