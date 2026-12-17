import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LinkTile, PageHeader } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { spaceAccess } from "@/config/navigation";
import { ERP_CONFIG } from "@/config/erp-menu";
import { pick, t } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: t(await getLocale(), "erpSetup") };
}

/** Configuración del ERP (se entra por el engranaje, ADR-089): una tarjeta por pantalla que el rol puede abrir. */
export default async function ErpSetupHome() {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const access = spaceAccess(user.permissions);
  const can = (p?: string | string[]) => user.permissions.has("admin.users.manage") || access.has(p);
  const links = ERP_CONFIG.links.filter((l) => can(l.permission));
  if (links.length === 0) redirect("/erp");
  return (
    <div className="space-y-6">
      <PageHeader title={t(locale, "erpSetup")} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {links.map((l, i) => (
          <LinkTile key={l.href} href={l.href} icon={<Icon name={l.icon ?? "admin"} className="size-5" />} title={pick(l, locale)} description={l.description ? pick(l.description, locale) : undefined} openLabel={t(locale, "open")} delay={i * 50} />
        ))}
      </div>
    </div>
  );
}
