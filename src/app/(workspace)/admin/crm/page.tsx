import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { DEAL_STAGES, LEAD_STAGES, OPTION_LISTS } from "@/lib/crm/config";
import type { CrmOption } from "@/lib/crm/data";
import { OptionsEditor } from "./options-editor";
import { getTr } from "@/lib/i18n/server";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Listas del CRM") };
}

export default async function CrmAdminPage() {
  const tr = await getTr(ADMIN);
  const user = await getCurrentUser();
  if (!user.permissions.has("crm.config.manage")) redirect("/");
  const supabase = await createClient();
  const { data } = await supabase.from("crm_options").select("id, list, code, label, position, is_active").order("position");
  const options = (data ?? []) as CrmOption[];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={tr("Administración")}
        title={tr("Listas del CRM")}
        description={tr("Renombra, agrega u oculta opciones. Ocultar no borra: los registros que ya la usan la conservan.")}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {OPTION_LISTS.map((l) => (
          <OptionsEditor key={l.list} list={l.list} title={l.label} usedIn={l.usedIn} options={options.filter((o) => o.list === l.list)} />
        ))}
      </div>

      <section className="rounded-(--radius-card) border border-(--border-card) bg-white p-6 shadow-(--shadow-card)">
        <h2 className="text-sm font-medium text-(--ink)">{tr("Etapas y reglas (fijas)")}</h2>
        <p className="mt-1 text-xs text-(--ink-muted)">
          {tr("Las etapas vienen de la propuesta aprobada y las usan las automatizaciones diarias (1:15 a. m.). Para cambiarlas se ajusta el sistema.")}
        </p>
        <div className="mt-4 grid gap-6 md:grid-cols-2">
          {[
            { title: "Leads", stages: LEAD_STAGES },
            { title: "Deals", stages: DEAL_STAGES },
          ].map((b) => (
            <div key={b.title}>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{b.title}</h3>
              <ol className="space-y-2">
                {b.stages.map((s) => (
                  <li key={s.code} className="flex gap-3 text-xs">
                    <span className="mt-0.5 size-3 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                    <span>
                      <span className="font-semibold text-(--ink)">
                        {s.number} {s.label}
                      </span>
                      <span className="block text-(--ink-muted)">{s.guide}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
