import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { ADMIN_ITEMS, spaceAccess } from "@/config/navigation";
import { Icon } from "@/components/layout/icons";
import { getCurrentUser } from "@/lib/session";
import { getLocale, getTr } from "@/lib/i18n/server";
import { ADMIN } from "@/lib/i18n/phrases/admin";

export async function generateMetadata() {
  return { title: (await getTr(ADMIN))("Administración") };
}

/** Panel de administración: una tarjeta por sección, solo las que el rol puede abrir. */
export default async function AdminHome() {
  const tr = await getTr(ADMIN);
  const en = (await getLocale()) === "en";
  const user = await getCurrentUser();
  const access = spaceAccess(user.permissions);
  const items = ADMIN_ITEMS.filter(access.allowItem);
  if (items.length === 0) redirect("/");

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={tr("Administración")} title={tr("Panel de administración")} description={tr("Configura quién entra, cómo se comporta el CRM y los canales de contacto.")} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {items.map((item, i) => (
          <Link
            key={item.href}
            href={item.href}
            className="maya-stagger group flex flex-col rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card) transition-all duration-200 hover:-translate-y-0.5 hover:shadow-(--shadow-floating)"
            style={{ animationDelay: `${i * 50}ms` }}
          >
            <span className="flex size-11 items-center justify-center rounded-2xl bg-(--surface-subtle) text-(--ink) transition-colors group-hover:bg-(--maya-neutral-black) group-hover:!text-white">
              <Icon name={item.icon ?? "admin"} className="size-5" />
            </span>
            <p className="mt-4 text-sm font-medium text-(--ink)">{en ? (item.labelEn ?? item.label) : item.label}</p>
            <p className="mt-1 flex-1 text-xs text-(--ink-muted)">{en ? (item.descriptionEn ?? item.description) : item.description}</p>
            <p className="mt-4 text-xs font-medium text-(--ink)">
              Abrir <span className="inline-block transition-transform group-hover:translate-x-1">→</span>
            </p>
          </Link>
        ))}
      </div>
    </div>
  );
}
