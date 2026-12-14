import { getCurrentUser } from "@/lib/session";
import { todayInMexico } from "@/lib/crm/config";
import { loadPeople } from "@/lib/crm/data";
import { loadAgenda } from "@/lib/crm/agenda-data";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { AgendaView } from "@/components/crm/agenda/agenda-view";
import { getTr } from "@/lib/i18n/server";
import { CRM_PAGES } from "@/lib/i18n/phrases/crm-pages";

export async function generateMetadata() {
  return { title: (await getTr(CRM_PAGES))("Agenda") };
}

export default async function AgendaPage({ searchParams }: { searchParams: Promise<{ vendedor?: string }> }) {
  const [{ vendedor }, user] = await Promise.all([searchParams, getCurrentUser()]);
  const canSeeAll = user.permissions.has("crm.deals.read");
  const today = todayInMexico();
  // Gerencia ve a todo el equipo (filtra en pantalla); el vendedor solo lo suyo (RLS).
  const owner = canSeeAll ? (vendedor && vendedor !== "todos" ? vendedor : null) : user.id;
  const [{ items, doneToday }, people] = await Promise.all([
    loadAgenda(canSeeAll ? null : owner, today),
    canSeeAll ? loadPeople() : Promise.resolve({ sellers: [], names: {} as Record<string, string> }),
  ]);

  return (
    <>
      <LiveRefresh
        topics={
          canSeeAll
            ? ["crm:tasks:all", "crm:lead:all", "crm:deal:all"]
            : [`crm:tasks:owner:${user.id}`, `crm:lead:owner:${user.id}`, `crm:deal:owner:${user.id}`]
        }
      />
      <AgendaView
        items={items}
        doneToday={doneToday}
        today={today}
        names={people.names}
        sellers={people.sellers}
        canSeeAll={canSeeAll}
        owner={owner}
        currentUserId={user.id}
      />
    </>
  );
}
