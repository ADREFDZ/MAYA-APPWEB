import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { spaceAccess } from "@/config/navigation";
import { findSection } from "@/config/sps-nav";
import { pick, t } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/session";

/** «Home» de cada menú del ERP, con los mismos accesos y en el mismo orden que el de SPS. */
export async function SectionHome({ sectionKey: key }: { sectionKey: string }) {
  const section = findSection(key);
  if (!section) notFound();
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const access = spaceAccess(user.permissions);
  const can = (p?: string | string[]) => user.permissions.has("admin.users.manage") || access.has(p);
  const groups = section.groups.map((g) => ({ ...g, links: g.links.filter((l) => can(l.permission)) })).filter((g) => g.links.length);
  const name = pick(section, locale);

  return (
    <div className="space-y-6">
      <PageHeader title={locale === "en" ? `${name} Home` : `${t(locale, "home")} de ${name}`} />
      {groups.length === 0 && <p className="text-sm text-(--ink-muted)">{t(locale, "noAccess")}</p>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {groups.map((g, gi) => (
          <section key={g.es} className="maya-stagger rounded-2xl border border-(--border-card) bg-white p-4 shadow-(--shadow-card)" style={{ animationDelay: `${gi * 50}ms` }}>
            <h2 className="mb-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{pick(g, locale)}</h2>
            <ul className="space-y-1">
              {g.links.map((l) => {
                const label = pick(l, locale);
                return (
                  <li key={l.en}>
                    {l.href ? (
                      <Link href={l.href} className="flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm font-medium text-(--ink) transition-colors hover:bg-(--surface-subtle)">
                        <span className="min-w-0 truncate">{label}</span>
                        <span aria-hidden className="shrink-0 text-(--ink-muted)" title={l.crm ? t(locale, "crmShortcut") : undefined}>{l.crm ? "↗" : "→"}</span>
                      </Link>
                    ) : (
                      <div title={l.phase ? `${t(locale, "phase")} ${l.phase}` : t(locale, "soon")} className="flex cursor-default items-center rounded-xl px-3 py-2 text-sm text-(--ink-muted)/60">
                        <span className="min-w-0 truncate">{label}</span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
